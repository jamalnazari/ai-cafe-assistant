import asyncio
import logging
from sqlalchemy import func, inspect, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from app.db.session import engine, Base, AsyncSessionLocal
from app.models.restaurant import RestaurantModel
from app.models.menu import MenuItemModel
from app.models.menu_category import MenuCategoryModel
from app.models.user import UserModel
from app.models.auth_session import AuthSessionModel  # noqa: F401 - ثبت مدل در metadata
from app.models.llm_api_key import LlmApiKeyModel
from app.core.config import DEFAULT_ADMIN_USERNAME, settings
from app.core.identity import placeholder_email
from app.core.security import hash_password
from app.services.branding_image_service import (
    SAMPLE_BACKGROUND_FILE,
    SAMPLE_LOGO_FILE,
    branding_image_service,
)

logger = logging.getLogger("cafe.init_db")


async def backfill_menu_categories(session: AsyncSession) -> None:
    """ساخت دسته‌های موجود در دیتابیس‌های قدیمی بدون تکرار."""
    item_categories = (
        await session.execute(
            select(MenuItemModel.restaurant_id, MenuItemModel.category).distinct()
        )
    ).all()
    existing_categories = set(
        (
            await session.execute(
                select(MenuCategoryModel.restaurant_id, MenuCategoryModel.name)
            )
        ).all()
    )

    for restaurant_id, item_category in item_categories:
        category_name = item_category.strip()
        category_key = (restaurant_id, category_name)
        if category_name and category_key not in existing_categories:
            session.add(
                MenuCategoryModel(restaurant_id=restaurant_id, name=category_name)
            )
            existing_categories.add(category_key)


async def apply_sample_branding(session: AsyncSession) -> None:
    """اگر کافه هنوز لوگو/پس‌زمینه ندارد، تصاویر نمونهٔ پروژه را نصب می‌کند."""
    restaurant = (
        await session.execute(
            select(RestaurantModel).where(RestaurantModel.slug == "demo")
        )
    ).scalar_one_or_none()
    if restaurant is None:
        return

    changed = False
    if not restaurant.logo_filename:
        sample_logo = branding_image_service.install_sample(SAMPLE_LOGO_FILE)
        if sample_logo:
            restaurant.logo_filename = sample_logo
            changed = True
    if not restaurant.background_filename:
        sample_background = branding_image_service.install_sample(
            SAMPLE_BACKGROUND_FILE
        )
        if sample_background:
            restaurant.background_filename = sample_background
            changed = True

    if changed:
        print("تصاویر نمونهٔ هویت کافه (لوگو و پس‌زمینه) نصب شد.")


async def backfill_usernames(conn) -> None:
    """برای کاربران قدیمی (که فقط ایمیل داشتند) نام کاربری می‌سازد.

    نام کاربری از بخش قبل از @ ایمیل گرفته می‌شود و در صورت تکراری بودن،
    شمارهٔ شناسه به آن اضافه می‌شود تا ایندکس یکتا قابل ساخت باشد.
    """
    rows = (
        await conn.execute(
            text("SELECT id, email, username FROM users ORDER BY id")
        )
    ).all()

    taken = {str(row[2]).lower() for row in rows if row[2]}
    for user_id, email, username in rows:
        if username:
            continue
        base = ""
        if email and "@" in str(email):
            base = str(email).split("@", 1)[0]
        base = "".join(
            char for char in base.lower() if char.isalnum() or char in {"_", "-", "."}
        ) or f"user_{user_id}"
        candidate = base
        suffix = 1
        while candidate in taken:
            suffix += 1
            candidate = f"{base}{suffix}"
        taken.add(candidate)
        await conn.execute(
            text("UPDATE users SET username = :username WHERE id = :user_id"),
            {"username": candidate, "user_id": user_id},
        )

    # اگر نام کاربری تکراری باقی مانده باشد، ایندکس ساخته نمی‌شود.
    duplicates = (
        await conn.execute(
            text(
                "SELECT username FROM users WHERE username IS NOT NULL "
                "GROUP BY lower(username) HAVING COUNT(*) > 1 LIMIT 1"
            )
        )
    ).first()
    if duplicates is None:
        await conn.execute(
            text(
                "CREATE UNIQUE INDEX IF NOT EXISTS ux_users_username_unique "
                "ON users (username)"
            )
        )


def table_column_names(sync_conn, table_name: str) -> set[str] | None:
    inspector = inspect(sync_conn)
    if not inspector.has_table(table_name):
        return None
    return {column["name"] for column in inspector.get_columns(table_name)}


def table_column_details(sync_conn, table_name: str) -> list[dict] | None:
    inspector = inspect(sync_conn)
    if not inspector.has_table(table_name):
        return None
    return inspector.get_columns(table_name)


async def rebuild_users_table_without_required_email(conn) -> None:
    """دیتابیس‌های نسخه‌های اول ستون email را NOT NULL ساخته بودند.

    ساخت صاحب کافهٔ بدون ایمیل روی چنین دیتابیس‌هایی با خطای «NOT NULL
    constraint failed: users.email» به خطای ۵۰۰ می‌رسید. جدول users با همان
    ساختار فعلی مدل بازسازی می‌شود تا email و سایر ستون‌ها nullable شوند؛
    همهٔ ردیف‌ها کپی می‌شوند و اگر هر مرحله‌ای خطا بدهد، کل تراکنش برمی‌گردد
    و جدول قدیمی دست‌نخورده می‌ماند.
    """
    old_columns = await conn.run_sync(table_column_details, "users")
    if old_columns is None:
        return
    old_names = {column["name"] for column in old_columns}

    model_columns = [
        "id",
        "username",
        "email",
        "password_hash",
        "role",
        "restaurant_id",
        "is_owner",
        "is_active",
        "created_at",
    ]
    shared = [name for name in model_columns if name in old_names]

    def select_expr(name: str) -> str:
        # مقادیر خالی ستون‌های قدیمی با پیش‌فرضِ منطقی پر می‌شوند تا کپی
        # به محدودیت NOT NULL ستون‌های جدید برخورد نکند.
        if name == "role":
            return "COALESCE(role, 'owner')"
        if name in {"is_owner", "is_active"}:
            return f"COALESCE({name}, 1)"
        return name

    insert_list = ", ".join(shared)
    select_list = ", ".join(select_expr(name) for name in shared)

    # تا پایان تراکنش بررسی کلیدهای خارجی به تعویق می‌افتد تا حذف جدول والد
    # (users) با وجود نشست‌های وصل، خطا ندهد؛ شناسه‌ها عوض نمی‌شوند.
    await conn.execute(text("PRAGMA defer_foreign_keys = ON"))
    await conn.execute(
        text(
            "CREATE TABLE users_new ("
            "id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, "
            "username VARCHAR(50), "
            "email VARCHAR(255), "
            "password_hash VARCHAR(255) NOT NULL, "
            "role VARCHAR(20) NOT NULL DEFAULT 'owner', "
            "restaurant_id INTEGER REFERENCES restaurants (id) ON DELETE SET NULL, "
            "is_owner BOOLEAN NOT NULL DEFAULT 1, "
            "is_active BOOLEAN NOT NULL DEFAULT 1, "
            "created_at DATETIME)"
        )
    )
    await conn.execute(
        text(
            f"INSERT INTO users_new ({insert_list}) "
            f"SELECT {select_list} FROM users"
        )
    )
    await conn.execute(text("DROP TABLE users"))
    await conn.execute(text("ALTER TABLE users_new RENAME TO users"))
    # ایندکس‌های همسان با مدل دوباره ساخته می‌شوند؛ با افتادن جدول قدیمی
    # ایندکس‌هایش هم افتاده‌اند.
    await conn.execute(
        text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_username ON users (username)")
    )
    await conn.execute(
        text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_email ON users (email)")
    )
    await conn.execute(
        text("CREATE INDEX IF NOT EXISTS ix_users_restaurant_id ON users (restaurant_id)")
    )


async def ensure_schema_columns(conn) -> None:
    """
    ستون‌های اضافه‌شده در نسخه‌های جدید را بدون حذف داده به جدول‌ها اضافه می‌کند.
    هم init_db و هم راه‌اندازی سرویس از این تابع استفاده می‌کنند تا دیتابیس‌های
    قدیمی (از جمله دیتابیس لپ‌تاپ کاربر) به‌صورت خودکار به‌روز شوند.
    """

    menu_item_columns = await conn.run_sync(table_column_names, "menu_items")
    if menu_item_columns is not None:
        # دیتابیس‌های قبلی بدون حذف داده به‌روزرسانی می‌شوند.
        if "image_filename" not in menu_item_columns:
            await conn.execute(
                text("ALTER TABLE menu_items ADD COLUMN image_filename VARCHAR(255)")
            )
        if "aliases" not in menu_item_columns:
            await conn.execute(
                text("ALTER TABLE menu_items ADD COLUMN aliases JSON")
            )
        if "sort_order" not in menu_item_columns:
            await conn.execute(
                text(
                    "ALTER TABLE menu_items ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0"
                )
            )

    category_columns = await conn.run_sync(table_column_names, "menu_categories")
    if category_columns is not None and "sort_order" not in category_columns:
        await conn.execute(
            text(
                "ALTER TABLE menu_categories ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0"
            )
        )

    restaurant_columns = await conn.run_sync(table_column_names, "restaurants")
    if restaurant_columns is not None:
        # هویت بصری کافه (لوگو و تصویر پس‌زمینه)
        if "logo_filename" not in restaurant_columns:
            await conn.execute(
                text("ALTER TABLE restaurants ADD COLUMN logo_filename VARCHAR(255)")
            )
        if "background_filename" not in restaurant_columns:
            await conn.execute(
                text(
                    "ALTER TABLE restaurants ADD COLUMN background_filename VARCHAR(255)"
                )
            )
        # توضیحات «دربارهٔ مجموعه» برای پاسخ‌های دستیار هوشمند
        if "about_text" not in restaurant_columns:
            await conn.execute(
                text("ALTER TABLE restaurants ADD COLUMN about_text TEXT")
            )
        # واژهٔ نمایشی قبل از نام کافه/رستوران
        if "label_word" not in restaurant_columns:
            await conn.execute(
                text(
                    "ALTER TABLE restaurants ADD COLUMN label_word VARCHAR(30) "
                    "NOT NULL DEFAULT 'کافه'"
                )
            )
        # اطلاعات تماس و سئوی محلی (صفحهٔ عمومی، دادهٔ ساخت‌یافته و نقشهٔ گوگل)
        seo_columns = {
            "address": "VARCHAR(255)",
            "phone": "VARCHAR(30)",
            # شناسهٔ اینستاگرام برای نمایش در کشوی صفحهٔ مشتری
            "instagram": "VARCHAR(30)",
            "opening_hours": "VARCHAR(255)",
            "price_range": "VARCHAR(40)",
            "city": "VARCHAR(60)",
            "cuisine_tags": "JSON",
            "faq": "JSON",
            # تم پیش‌فرض صفحهٔ مشتری به‌انتخاب صاحب کافه
            "default_theme": "VARCHAR(20)",
        }
        for column, ddl in seo_columns.items():
            if column not in restaurant_columns:
                await conn.execute(
                    text(f"ALTER TABLE restaurants ADD COLUMN {column} {ddl}")
                )
        if "city" not in restaurant_columns:
            await conn.execute(
                text("UPDATE restaurants SET city = 'گرگان' WHERE city IS NULL")
            )

    # --- کاربران: نام کاربری، نقش، اتصال به کافه و فعال/غیرفعال ---
    user_columns = await conn.run_sync(table_column_names, "users")
    if user_columns is not None:
        if "username" not in user_columns:
            await conn.execute(
                text("ALTER TABLE users ADD COLUMN username VARCHAR(50)")
            )
        if "role" not in user_columns:
            await conn.execute(
                text(
                    "ALTER TABLE users ADD COLUMN role VARCHAR(20) "
                    "NOT NULL DEFAULT 'owner'"
                )
            )
        if "is_active" not in user_columns:
            await conn.execute(
                text(
                    "ALTER TABLE users ADD COLUMN is_active BOOLEAN "
                    "NOT NULL DEFAULT 1"
                )
            )
        if "restaurant_id" not in user_columns:
            await conn.execute(
                text("ALTER TABLE users ADD COLUMN restaurant_id INTEGER")
            )

        # دیتابیس‌های نسخه‌های اول email را اجباری گرفته بودند؛ ساخت صاحب
        # کافهٔ بدون ایمیل روی آن‌ها خطای ۵۰۰ می‌داد. جدول بازسازی می‌شود.
        user_details = await conn.run_sync(table_column_details, "users")
        email_detail = next(
            (column for column in user_details if column["name"] == "email"),
            None,
        )
        if email_detail is not None and not email_detail["nullable"]:
            await rebuild_users_table_without_required_email(conn)

        await backfill_usernames(conn)

    if menu_item_columns is None:
        return

    # کلید آیتم باید در هر رستوران یکتا باشد تا LLM و API دچار ابهام نشوند.
    duplicate_keys = (
        await conn.execute(
            text(
                "SELECT restaurant_id, item_key, COUNT(*) AS duplicate_count "
                "FROM menu_items GROUP BY restaurant_id, item_key "
                "HAVING duplicate_count > 1 LIMIT 1"
            )
        )
    ).first()
    if duplicate_keys is None:
        await conn.execute(
            text(
                "CREATE UNIQUE INDEX IF NOT EXISTS "
                "ux_menu_items_restaurant_item_key "
                "ON menu_items (restaurant_id, item_key)"
            )
        )
    else:
        print(
            "هشدار: کلید آیتم تکراری پیدا شد و ایندکس یکتا ساخته نشد: "
            f"{duplicate_keys}"
        )


async def ensure_admin_user(session: AsyncSession) -> None:
    """در اولین اجرا حساب مدیر کل را می‌سازد تا پنل مدیریت در دسترس باشد."""
    username = (settings.ADMIN_USERNAME or DEFAULT_ADMIN_USERNAME).strip().lower()

    existing_admin = (
        await session.execute(
            select(UserModel).where(UserModel.role == "admin").limit(1)
        )
    ).scalar_one_or_none()
    if existing_admin is not None:
        return

    same_username = (
        await session.execute(
            select(UserModel).where(func.lower(UserModel.username) == username)
        )
    ).scalar_one_or_none()

    if same_username is not None:
        same_username.role = "admin"
        same_username.is_active = True
    else:
        session.add(
            UserModel(
                username=username,
                # در دیتابیس‌های قدیمی ستون email اجباری است؛ این نشانی
                # فقط جای‌نگهدار است و به کاربر نمایش داده نمی‌شود.
                email=placeholder_email(username),
                password_hash=hash_password(settings.ADMIN_PASSWORD),
                role="admin",
                is_owner=True,
                is_active=True,
            )
        )
        print(
            "حساب مدیر کل ساخته شد "
            f"(نام کاربری: {username} | رمز پیش‌فرض در .env قابل تغییر است)"
        )


async def link_orphan_owners(session: AsyncSession) -> None:
    """کاربران صاحبِ کافه‌ای که به کافه‌ای وصل نیستند را گزارش می‌کند.

    اتصال خودکار به اولین کافه، مدیریت کافه‌ای را که کاربر هرگز مالکش نبوده
    می‌دهد (اضافه‌صلاحیتی)؛ پس فقط هشدار می‌دهیم و مدیر کل باید از پنل، کافهٔ
    صاحب را تعیین کند.
    """
    orphans = (
        await session.execute(
            select(UserModel).where(
                UserModel.role == "owner",
                UserModel.restaurant_id.is_(None),
            )
        )
    ).scalars().all()
    for owner in orphans:
        logger.warning(
            "کاربر صاحب کافه %r به هیچ کافه‌ای وصل نیست؛ از پنل مدیر کل کافهٔ او را تعیین کنید.",
            owner.username or owner.email,
        )


def parse_env_text(text_content: str) -> list[tuple[str, str, str | None]]:
    """استخراج اتصال‌های LLM از متن یک فایل .env (حتی خطوط کامنت‌شده).

    هر بلوک «AI_BASE_URL + AI_API_KEY + LLM_MODEL» یک اتصال است؛ مقدار اصلی
    هر فیلد همان متن پیش از «#» است و کلیدِ بی base_url نادیده گرفته می‌شود.
    """
    entries: list[tuple[str, str, str | None]] = []
    seen: set[tuple[str, str]] = set()

    base_url: str | None = None
    model: str | None = None
    for raw_line in text_content.splitlines():
        # خط کامنت‌شده هم پیکربندی ثبت‌شده است؛ علامت # ابتدا برداشته می‌شود.
        line = raw_line.strip()
        if line.startswith("#"):
            line = line[1:].strip()
        if not line or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        # مقدار اصلی، قبل از کامنتِ انتهایی
        value = value.split("#", 1)[0].strip()
        if not value:
            continue
        if key == "AI_BASE_URL":
            base_url = value.rstrip("/")
        elif key == "LLM_MODEL":
            model = value
        elif key == "AI_API_KEY":
            if base_url and value != "mock-key" and (base_url, value) not in seen:
                seen.add((base_url, value))
                entries.append((base_url, value, model))

    return entries


def parse_env_llm_entries() -> list[tuple[str, str, str | None]]:
    """خواندن همهٔ فایل‌های .env پروژه و ادغام اتصال‌های یافت‌شده."""
    from app.core.config import API_DIR, BASE_DIR

    env_paths = [BASE_DIR / ".env", API_DIR / ".env"]
    entries: list[tuple[str, str, str | None]] = []
    seen: set[tuple[str, str]] = set()
    for path in env_paths:
        try:
            text_content = path.read_text(encoding="utf-8")
        except OSError:
            continue
        for base_url, api_key, model in parse_env_text(text_content):
            if (base_url, api_key) not in seen:
                seen.add((base_url, api_key))
                entries.append((base_url, api_key, model))
    return entries


async def seed_llm_keys_from_env(session: AsyncSession) -> None:
    """نمایش اولیهٔ کلیدهای .env در پنل؛ فقط یک‌بار وقتی جدول خالی است.

    منابع seed: بلوک‌های AI_BASE_URL/AI_API_KEY در فایل‌های .env (حتی کامنت‌شده)
    و همچنین پیکربندی فعالِ محیط اجرا (در Docker از env_file می‌آید و فایل
    .env داخل کانتینر وجود ندارد).
    """
    count = await session.scalar(select(func.count(LlmApiKeyModel.id)))
    if count:
        return

    entries = parse_env_llm_entries()
    seen = {(base_url, api_key) for base_url, api_key, _ in entries}
    active_key = (settings.AI_API_KEY or "").strip()
    if (
        settings.LLM_PROVIDER != "mock"
        and active_key
        and active_key != "mock-key"
        and (settings.AI_BASE_URL, active_key) not in seen
    ):
        entries.append(
            (settings.AI_BASE_URL.rstrip("/"), active_key, settings.LLM_MODEL or None)
        )
    if not entries:
        return

    for base_url, api_key, model in entries:
        session.add(
            LlmApiKeyModel(
                label=None,
                base_url=base_url,
                api_key=api_key,
                model=model,
                is_active=True,
            )
        )
    await session.commit()
    logger.info("تعداد %s کلید هوش مصنوعی از .env به پنل اضافه شد", len(entries))


async def init_db():
    print("در حال به‌روزرسانی جدول‌ها در SQLite...")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await ensure_schema_columns(conn)
    async with AsyncSessionLocal() as session:
        # ساخت کاربر اولیه صاحب کافه
        user_result = await session.execute(
            select(UserModel).where(UserModel.email == "owner@cafe.com")
        )
        if not user_result.scalar_one_or_none():
            owner_user = UserModel(
                username="owner",
                email="owner@cafe.com",
                password_hash=hash_password("123456"),
                role="owner",
                is_owner=True,
                is_active=True,
            )
            session.add(owner_user)
            print(
                "کاربر صاحب کافه ساخته شد "
                "(نام کاربری: owner | ایمیل: owner@cafe.com | رمز: 123456)"
            )

        # ساخت کافه اولیه
        restaurant_result = await session.execute(
            select(RestaurantModel).where(RestaurantModel.slug == "demo")
        )
        if not restaurant_result.scalar_one_or_none():
            demo_restaurant = RestaurantModel(
                slug="demo",
                name="کافهٔ آزمایشی",
                categories=[
                    MenuCategoryModel(name="نوشیدنی گرم"),
                    MenuCategoryModel(name="نوشیدنی سرد"),
                    MenuCategoryModel(name="غذای گرم"),
                    MenuCategoryModel(name="دسر"),
                ],
                items=[
                    MenuItemModel(
                        item_key="latte",
                        name="لاته",
                        category="نوشیدنی گرم",
                        description="اسپرسو همراه با شیر بخار داده‌شده.",
                        ingredients=["اسپرسو", "شیر"],
                        allergens=["شیر"],
                        is_spicy=False,
                        serving_temperature="hot",
                        price_amount=1_450_000,
                        price_currency="IRR",
                    ),
                    MenuItemModel(
                        item_key="lemonade",
                        name="لیموناد",
                        category="نوشیدنی سرد",
                        description="نوشیدنی خنک با آب‌لیمو و شکر.",
                        ingredients=["آب‌لیمو", "آب", "شکر"],
                        allergens=None,
                        is_spicy=False,
                        serving_temperature="cold",
                        price_amount=950_000,
                        price_currency="IRR",
                    ),
                    MenuItemModel(
                        item_key="spicy-chicken-sandwich",
                        name="ساندویچ مرغ تند",
                        category="غذای گرم",
                        description="ساندویچ مرغ با سس تند.",
                        ingredients=["نان", "مرغ", "سس تند", "کاهو"],
                        allergens=["گلوتن"],
                        is_spicy=True,
                        serving_temperature="hot",
                        price_amount=2_800_000,
                        price_currency="IRR",
                    ),
                ],
            )
            session.add(demo_restaurant)
            print("داده‌های اولیه کافه اضافه شد.")

        await session.flush()
        await backfill_menu_categories(session)
        await apply_sample_branding(session)
        await ensure_admin_user(session)
        await link_orphan_owners(session)
        await seed_llm_keys_from_env(session)
        await session.commit()


if __name__ == "__main__":
    asyncio.run(init_db())