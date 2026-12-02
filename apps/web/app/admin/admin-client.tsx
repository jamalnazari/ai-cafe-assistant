"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import {
  Check,
  CircleAlert,
  Coffee,
  Copy,
  ExternalLink,
  KeyRound,
  LoaderCircle,
  LogOut,
  Pencil,
  Plus,
  Power,
  Printer,
  QrCode,
  Search,
  ShieldCheck,
  Store,
  Trash2,
  UserRound,
  UtensilsCrossed,
  X,
} from "lucide-react";

import Modal from "@/components/ui/modal";
import ThemeSwitcher from "@/components/theme-switcher";
import { ToastViewport, useToasts } from "@/components/ui/toast";
// خوانندهٔ خطاهای API با ترجمهٔ فارسی پیام‌های اعتبارسنجی.
import { readApiError as getError } from "@/lib/api-errors";
import { cn } from "@/lib/cn";
import { formatNumber } from "@/lib/format";

import {
  LABEL_SUGGESTIONS,
  type AdminRestaurant,
  type CafeFaq,
  type LlmApiKey,
  type LlmKeysList,
} from "./types";

type AdminClientProps = {
  initialRestaurants: AdminRestaurant[];
  baseUrl: string;
  adminUsername: string;
};

type CafeForm = {
  name: string;
  label_word: string;
  slug: string;
  about: string;
  owner_username: string;
  owner_password: string;
  // اطلاعات تماس و سئوی محلی
  address: string;
  phone: string;
  opening_hours: string;
  price_range: string;
  city: string;
  cuisine_tags: string;
  faq: string;
};

const EMPTY_FORM: CafeForm = {
  name: "",
  label_word: "کافه",
  slug: "",
  about: "",
  owner_username: "",
  owner_password: "",
  address: "",
  phone: "",
  opening_hours: "",
  price_range: "",
  city: "گرگان",
  cuisine_tags: "",
  faq: "",
};

/** «برچسب‌ها» را از رشتهٔ جداشده با ویرگول به آرایه تبدیل می‌کند. */
function parseTags(value: string): string[] {
  return value
    .split(/[,،]/)
    .map((tag) => tag.trim())
    .filter(Boolean)
    .slice(0, 8);
}

/** خطوط «پرسش | پاسخ» را به آرایهٔ FAQ تبدیل می‌کند. */
function parseFaq(value: string): CafeFaq[] {
  return value
    .split("\n")
    .map((line) => line.split("|"))
    .filter((parts) => parts.length >= 2)
    .map((parts) => ({
      question: parts[0].trim(),
      answer: parts.slice(1).join("|").trim(),
    }))
    .filter((item) => item.question.length >= 3 && item.answer.length > 0)
    .slice(0, 10);
}

function formatFaq(faq: CafeFaq[] | null | undefined): string {
  return (faq ?? [])
    .map((item) => `${item.question} | ${item.answer}`)
    .join("\n");
}

const USERNAME_PATTERN = /^[a-z0-9][a-z0-9_.-]{2,31}$/;

function validateOwnerUsername(value: string): string | null {
  if (!value.trim()) return "نام کاربری صاحب کافه را وارد کنید.";
  if (!USERNAME_PATTERN.test(value.trim())) {
    return "نام کاربری باید ۳ تا ۳۲ نویسه و فقط شامل حروف کوچک انگلیسی، عدد، نقطه، خط تیره یا زیرخط باشد و با حرف یا عدد شروع شود.";
  }
  return null;
}

/** فیلدهای تماس مشترک بین ساخت و ویرایش کافه. */
function contactBody(form: CafeForm) {
  return {
    address: form.address.trim() || null,
    phone: form.phone.trim() || null,
    opening_hours: form.opening_hours.trim() || null,
    price_range: form.price_range.trim() || null,
    city: form.city.trim() || null,
    cuisine_tags: parseTags(form.cuisine_tags),
  };
}

export default function AdminClient({
  initialRestaurants,
  baseUrl,
  adminUsername,
}: AdminClientProps) {
  const router = useRouter();
  const { toasts, push, dismiss } = useToasts();

  const [restaurants, setRestaurants] =
    useState<AdminRestaurant[]>(initialRestaurants);
  const [loadingList, setLoadingList] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<AdminRestaurant | null>(null);
  const [form, setForm] = useState<CafeForm>(EMPTY_FORM);

  const [qrCafe, setQrCafe] = useState<AdminRestaurant | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminRestaurant | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);

  // --- جست‌وجوی کافه‌ها و حذف کامل (purge) ---
  const [searchQuery, setSearchQuery] = useState("");
  const [purgeTarget, setPurgeTarget] = useState<AdminRestaurant | null>(null);
  const [purgeConfirm, setPurgeConfirm] = useState("");
  const [purging, setPurging] = useState(false);

  // --- کلیدهای سرویس هوش مصنوعی ---
  const [llmKeys, setLlmKeys] = useState<LlmApiKey[]>([]);
  const [racingEnabled, setRacingEnabled] = useState(false);
  // true اولیه برای نمایش اسپینر اولین دریافت (بدون setState داخل افکت)
  const [loadingKeys, setLoadingKeys] = useState(true);
  const [keyModalOpen, setKeyModalOpen] = useState(false);
  const [keyEditing, setKeyEditing] = useState<LlmApiKey | null>(null);
  const [keyForm, setKeyForm] = useState({
    label: "",
    base_url: "",
    api_key: "",
    model: "",
  });
  const [keySaving, setKeySaving] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [keyBusy, setKeyBusy] = useState<number | null>(null);
  const [pendingKeyDelete, setPendingKeyDelete] = useState<number | null>(null);

  const fetchKeys = async () => {
    try {
      const response = await fetch("/api/v1/admin/llm-keys", {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (response.status === 401) {
        router.replace("/login");
        return;
      }
      if (!response.ok) {
        throw new Error(await getError(response, "دریافت کلیدها ناموفق بود."));
      }
      const data = (await response.json()) as LlmKeysList;
      setLlmKeys(data.keys);
      setRacingEnabled(data.racing_enabled);
    } catch (error) {
      push(error instanceof Error ? error.message : "خطا در دریافت کلیدها", "error");
    } finally {
      setLoadingKeys(false);
    }
  };

  useEffect(() => {
    // دریافت اولین فهرست؛ setStateها بعد از await اجرا می‌شوند نه همگام.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void fetchKeys();
    // فقط در اولین نمایش؛ بعد از هر تغییر خودمان fetchKeys را صدا می‌زنیم.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openKeyCreate = () => {
    setKeyEditing(null);
    setKeyForm({ label: "", base_url: "", api_key: "", model: "" });
    setKeyError(null);
    setKeyModalOpen(true);
  };

  const openKeyEdit = (item: LlmApiKey) => {
    setKeyEditing(item);
    setKeyForm({
      label: item.label ?? "",
      base_url: item.base_url,
      // کلید فعلی ماسک‌شده است؛ خالی یعنی همان قبلی بماند.
      api_key: "",
      model: item.model ?? "",
    });
    setKeyError(null);
    setKeyModalOpen(true);
  };

  const submitKey = async (event: React.FormEvent) => {
    event.preventDefault();
    if (keySaving) return;
    if (!keyForm.base_url.trim()) {
      setKeyError("نشانی سرویس (Base URL) را وارد کنید.");
      return;
    }
    if (!keyEditing && keyForm.api_key.trim().length < 8) {
      setKeyError("کلید API را وارد کنید (حداقل ۸ نویسه).");
      return;
    }
    setKeySaving(true);
    setKeyError(null);
    try {
      const body: Record<string, unknown> = {
        label: keyForm.label.trim() || null,
        base_url: keyForm.base_url.trim(),
        model: keyForm.model.trim() || null,
      };
      if (keyForm.api_key.trim()) {
        body.api_key = keyForm.api_key.trim();
      }
      const response = await fetch(
        keyEditing
          ? `/api/v1/admin/llm-keys/${keyEditing.id}`
          : "/api/v1/admin/llm-keys",
        {
          method: keyEditing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(body),
        },
      );
      if (response.status === 401) {
        router.replace("/login");
        return;
      }
      if (!response.ok) {
        throw new Error(await getError(response, "ذخیرهٔ کلید ناموفق بود."));
      }
      setKeyModalOpen(false);
      push(keyEditing ? "کلید ویرایش شد." : "کلید اضافه شد و در مسابقهٔ پاسخ شرکت می‌کند.");
      await fetchKeys();
    } catch (error) {
      setKeyError(error instanceof Error ? error.message : "ذخیرهٔ کلید ناموفق بود.");
    } finally {
      setKeySaving(false);
    }
  };

  const toggleKey = async (item: LlmApiKey) => {
    if (keyBusy) return;
    setKeyBusy(item.id);
    try {
      const response = await fetch(`/api/v1/admin/llm-keys/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ is_active: !item.is_active }),
      });
      if (response.status === 401) {
        router.replace("/login");
        return;
      }
      if (!response.ok) {
        throw new Error(await getError(response, "تغییر وضعیت کلید ناموفق بود."));
      }
      await fetchKeys();
      push(item.is_active ? "کلید غیرفعال شد." : "کلید فعال شد.");
    } catch (error) {
      push(error instanceof Error ? error.message : "تغییر وضعیت ناموفق بود.", "error");
    } finally {
      setKeyBusy(null);
    }
  };

  const confirmKeyDelete = async (item: LlmApiKey) => {
    // کلیک اول: تایید بگیرد؛ کلیک دوم: حذف واقعی
    if (pendingKeyDelete !== item.id) {
      setPendingKeyDelete(item.id);
      return;
    }
    if (keyBusy) return;
    setKeyBusy(item.id);
    try {
      const response = await fetch(`/api/v1/admin/llm-keys/${item.id}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (response.status === 401) {
        router.replace("/login");
        return;
      }
      if (!response.ok) {
        throw new Error(await getError(response, "حذف کلید ناموفق بود."));
      }
      setPendingKeyDelete(null);
      push("کلید حذف شد.");
      await fetchKeys();
    } catch (error) {
      push(error instanceof Error ? error.message : "حذف کلید ناموفق بود.", "error");
    } finally {
      setKeyBusy(null);
    }
  };

  const stats = useMemo(
    () => ({
      total: restaurants.length,
      active: restaurants.filter((cafe) => cafe.is_active).length,
      items: restaurants.reduce((sum, cafe) => sum + cafe.item_count, 0),
      owners: restaurants.filter((cafe) => cafe.owner_username).length,
    }),
    [restaurants],
  );

  const refresh = async () => {
    setLoadingList(true);
    try {
      const response = await fetch("/api/v1/admin/restaurants", {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (response.status === 401) {
        router.replace("/login");
        return;
      }
      if (!response.ok) {
        throw new Error(await getError(response, "دریافت فهرست کافه‌ها ناموفق بود."));
      }
      setRestaurants((await response.json()) as AdminRestaurant[]);
    } catch (error) {
      push(error instanceof Error ? error.message : "خطا در دریافت فهرست", "error");
    } finally {
      setLoadingList(false);
    }
  };

  // کافه‌های فیلترشده بر اساس جست‌وجو (نام، نشانی، کاربر، شهر یا برچسب)
  const visibleRestaurants = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return restaurants;
    return restaurants.filter((cafe) => {
      const haystack = [
        cafe.name,
        `${cafe.label_word ?? ""} ${cafe.name}`,
        cafe.slug,
        cafe.owner_username ?? "",
        cafe.city ?? "",
        (cafe.cuisine_tags ?? []).join(" "),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [restaurants, searchQuery]);

  const confirmPurge = async () => {
    if (!purgeTarget || purging) return;
    if (purgeConfirm.trim() !== purgeTarget.name) {
      push("نام تأیید با نام کافه مطابقت ندارد.", "error");
      return;
    }
    setPurging(true);
    try {
      const response = await fetch(
        `/api/v1/admin/restaurants/${purgeTarget.id}/purge?confirm_name=${encodeURIComponent(
          purgeTarget.name,
        )}`,
        { method: "DELETE", credentials: "same-origin" },
      );
      if (response.status === 401) {
        router.replace("/login");
        return;
      }
      if (!response.ok) {
        throw new Error(await getError(response, "حذف کامل کافه ناموفق بود."));
      }
      const data = (await response.json()) as { message: string };
      setRestaurants((current) =>
        current.filter((cafe) => cafe.id !== purgeTarget.id),
      );
      setPurgeTarget(null);
      setPurgeConfirm("");
      push(data.message ?? "کافه برای همیشه حذف شد.");
    } catch (error) {
      push(error instanceof Error ? error.message : "حذف کامل ناموفق بود.", "error");
    } finally {
      setPurging(false);
    }
  };

  const openCreate = () => {
    setForm(EMPTY_FORM);
    setFormError(null);
    setShowCreate(true);
  };  const openEdit = (cafe: AdminRestaurant) => {
    setForm({
      name: cafe.name,
      label_word: cafe.label_word,
      slug: cafe.slug,
      about: cafe.about ?? "",
      owner_username: cafe.owner_username ?? "",
      owner_password: "",
      address: cafe.address ?? "",
      phone: cafe.phone ?? "",
      opening_hours: cafe.opening_hours ?? "",
      price_range: cafe.price_range ?? "",
      city: cafe.city ?? "گرگان",
      cuisine_tags: (cafe.cuisine_tags ?? []).join("، "),
      faq: formatFaq(cafe.faq),
    });
    setFormError(null);
    setEditing(cafe);
  };

  const submitCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const usernameError = validateOwnerUsername(form.owner_username);
    if (usernameError) {
      setFormError(usernameError);
      return;
    }
    if (form.owner_password.length < 8) {
      setFormError("رمز عبور صاحب کافه باید حداقل ۸ نویسه باشد.");
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const response = await fetch("/api/v1/admin/restaurants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          name: form.name,
          label_word: form.label_word,
          slug: form.slug.trim() || null,
          about: form.about.trim() || null,
          owner_username: form.owner_username,
          owner_password: form.owner_password,
          ...contactBody(form),
          faq: parseFaq(form.faq),
        }),
      });
      if (!response.ok) {
        throw new Error(await getError(response, "ساخت کافه ناموفق بود."));
      }
      const created = (await response.json()) as AdminRestaurant;
      setRestaurants((current) => [...current, created]);
      setShowCreate(false);
      push("کافه ساخته شد؛ کد QR آن آماده است.");
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "ساخت کافه ناموفق بود.");
    } finally {
      setSaving(false);
    }
  };

  const submitEdit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editing || saving) return;
    const usernameError = form.owner_username
      ? validateOwnerUsername(form.owner_username)
      : null;
    if (usernameError) {
      setFormError(usernameError);
      return;
    }
    if (form.owner_password && form.owner_password.length < 8) {
      setFormError("رمز عبور جدید باید حداقل ۸ نویسه باشد.");
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const body: Record<string, unknown> = {
        name: form.name,
        label_word: form.label_word,
        slug: form.slug.trim() || null,
        about: form.about.trim(),
        ...contactBody(form),
        faq: parseFaq(form.faq),
      };
      if (form.owner_username && form.owner_username !== editing.owner_username) {
        body.owner_username = form.owner_username;
      }
      if (form.owner_password) {
        body.owner_password = form.owner_password;
      }

      const response = await fetch(
        `/api/v1/admin/restaurants/${editing.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) {
        throw new Error(await getError(response, "ذخیرهٔ تغییرات ناموفق بود."));
      }
      const updated = (await response.json()) as AdminRestaurant;
      setRestaurants((current) =>
        current.map((cafe) => (cafe.id === updated.id ? updated : cafe)),
      );
      setEditing(null);
      push("تغییرات کافه ذخیره شد.");
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : "ذخیرهٔ تغییرات ناموفق بود.",
      );
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (cafe: AdminRestaurant) => {
    setBusyId(cafe.id);
    try {
      const response = await fetch(
        cafe.is_active
          ? `/api/v1/admin/restaurants/${cafe.id}`
          : `/api/v1/admin/restaurants/${cafe.id}/restore`,
        {
          method: cafe.is_active ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: cafe.is_active ? JSON.stringify({ is_active: false }) : undefined,
        },
      );
      if (!response.ok) {
        throw new Error(await getError(response, "تغییر وضعیت ناموفق بود."));
      }
      await refresh();
      push(
        cafe.is_active
          ? "کافه غیرفعال شد؛ QR و ورود صاحب آن کار نمی‌کند."
          : "کافه دوباره فعال شد.",
      );
    } catch (error) {
      push(error instanceof Error ? error.message : "تغییر وضعیت ناموفق بود", "error");
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const response = await fetch(
        `/api/v1/admin/restaurants/${deleteTarget.id}`,
        { method: "DELETE", credentials: "same-origin" },
      );
      if (!response.ok) {
        throw new Error(await getError(response, "حذف کافه ناموفق بود."));
      }
      setRestaurants((current) =>
        current.map((cafe) =>
          cafe.id === deleteTarget.id
            ? { ...cafe, is_active: false, owner_is_active: false }
            : cafe,
        ),
      );
      setDeleteTarget(null);
      push("کافه حذف شد و کد QR آن دیگر معتبر نیست.");
    } catch (error) {
      push(error instanceof Error ? error.message : "حذف کافه ناموفق بود.", "error");
    } finally {
      setDeleting(false);
    }
  };

  const copyLink = async (cafe: AdminRestaurant) => {
    try {
      await navigator.clipboard.writeText(`${baseUrl}${cafe.menu_path}`);
      push("لینک منو کپی شد.");
    } catch {
      push("کپی لینک ممکن نشد.", "error");
    }
  };

  const logout = async () => {
    await fetch("/api/v1/auth/logout", {
      method: "POST",
      credentials: "same-origin",
    }).catch(() => null);
    router.replace("/login");
    router.refresh();
  };

  const formFields = (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="cafe-name" className="text-[10px] font-bold text-ink-soft">
            نام کافه / رستوران
          </label>
          <input
            id="cafe-name"
            value={form.name}
            onChange={(event) =>
              setForm((current) => ({ ...current, name: event.target.value }))
            }
            maxLength={60}
            required
            placeholder="تراس"
            className="w-full rounded-xl border border-line bg-surface-muted px-3 py-2.5 text-[11px] text-ink outline-none placeholder:text-ink-faint focus:border-primary focus:ring-4 focus:ring-primary/15"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="cafe-label" className="text-[10px] font-bold text-ink-soft">
            واژهٔ نمایشی
          </label>
          <input
            id="cafe-label"
            list="label-suggestions"
            value={form.label_word}
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                label_word: event.target.value,
              }))
            }
            maxLength={30}
            required
            placeholder="کافه / رستوران / کافه رستوران"
            className="w-full rounded-xl border border-line bg-surface-muted px-3 py-2.5 text-[11px] text-ink outline-none placeholder:text-ink-faint focus:border-primary focus:ring-4 focus:ring-primary/15"
          />
          <datalist id="label-suggestions">
            {LABEL_SUGGESTIONS.map((label) => (
              <option key={label} value={label} />
            ))}
          </datalist>
        </div>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="cafe-slug" className="text-[10px] font-bold text-ink-soft">
          نشانی منو (اختیاری)
        </label>
        <input
          id="cafe-slug"
          value={form.slug}
          onChange={(event) =>
            setForm((current) => ({ ...current, slug: event.target.value }))
          }
          dir="ltr"
          maxLength={40}
          placeholder="teras"
          className="w-full rounded-xl border border-line bg-surface-muted px-3 py-2.5 text-left text-[11px] text-ink outline-none placeholder:text-ink-faint focus:border-primary focus:ring-4 focus:ring-primary/15"
        />
        <p className="text-[10px] text-ink-faint">
          خالی بگذارید تا خودکار ساخته شود. لینک QR:{" "}
          <span dir="ltr">/r/{form.slug || "…"}</span>
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="owner-username" className="text-[10px] font-bold text-ink-soft">
            نام کاربری صاحب کافه
          </label>
          <input
            id="owner-username"
            value={form.owner_username}
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                owner_username: event.target.value,
              }))
            }
            dir="ltr"
            maxLength={32}
            required
            pattern="[a-z0-9][a-z0-9_.\-]{2,31}"
            title="حروف کوچک انگلیسی، عدد، نقطه، خط تیره یا زیرخط"
            placeholder="teras_owner"
            className="w-full rounded-xl border border-line bg-surface-muted px-3 py-2.5 text-left text-[11px] text-ink outline-none placeholder:text-ink-faint focus:border-primary focus:ring-4 focus:ring-primary/15"
          />
          <p className="text-[10px] text-ink-faint">
            ۳ تا ۳۲ نویسه؛ حروف کوچک انگلیسی، عدد، نقطه، خط تیره یا زیرخط.
          </p>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="owner-password" className="text-[10px] font-bold text-ink-soft">
            رمز عبور {editing ? "(برای تغییر)" : ""}
          </label>
          <input
            id="owner-password"
            type="password"
            value={form.owner_password}
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                owner_password: event.target.value,
              }))
            }
            dir="ltr"
            minLength={8}
            maxLength={128}
            required={!editing}
            placeholder={editing ? "خالی = بدون تغییر" : "حداقل ۸ نویسه"}
            className="w-full rounded-xl border border-line bg-surface-muted px-3 py-2.5 text-left text-[11px] text-ink outline-none placeholder:text-ink-faint focus:border-primary focus:ring-4 focus:ring-primary/15"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="cafe-about" className="text-[10px] font-bold text-ink-soft">
          دربارهٔ مجموعه (اختیاری)
        </label>
        <textarea
          id="cafe-about"
          value={form.about}
          onChange={(event) =>
            setForm((current) => ({ ...current, about: event.target.value }))
          }
          rows={3}
          maxLength={1500}
          placeholder="ساعت کاری، آدرس، امکانات…"
          className="w-full resize-y rounded-xl border border-line bg-surface-muted px-3 py-2.5 text-[11px] leading-6 text-ink outline-none placeholder:text-ink-faint focus:border-primary focus:ring-4 focus:ring-primary/15"
        />
      </div>

      <fieldset className="space-y-3 rounded-2xl border border-line bg-surface-muted/40 p-3">
        <legend className="px-1 text-[10px] font-bold text-ink-soft">
          اطلاعات تماس و سئو (برای دیده‌شدن در گوگل)
        </legend>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="cafe-city" className="text-[10px] font-bold text-ink-soft">
              شهر
            </label>
            <input
              id="cafe-city"
              value={form.city}
              onChange={(event) =>
                setForm((current) => ({ ...current, city: event.target.value }))
              }
              maxLength={60}
              placeholder="گرگان"
              className="w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-[11px] text-ink outline-none placeholder:text-ink-faint focus:border-primary focus:ring-4 focus:ring-primary/15"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="cafe-phone" className="text-[10px] font-bold text-ink-soft">
              تلفن تماس
            </label>
            <input
              id="cafe-phone"
              value={form.phone}
              onChange={(event) =>
                setForm((current) => ({ ...current, phone: event.target.value }))
              }
              dir="ltr"
              maxLength={30}
              placeholder="017-32123456"
              className="w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-left text-[11px] text-ink outline-none placeholder:text-ink-faint focus:border-primary focus:ring-4 focus:ring-primary/15"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="cafe-address" className="text-[10px] font-bold text-ink-soft">
            آدرس
          </label>
          <input
            id="cafe-address"
            value={form.address}
            onChange={(event) =>
              setForm((current) => ({ ...current, address: event.target.value }))
            }
            maxLength={255}
            placeholder="گرگان، خیابان شهید بهشتی، پلاک ۱۲"
            className="w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-[11px] text-ink outline-none placeholder:text-ink-faint focus:border-primary focus:ring-4 focus:ring-primary/15"
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="cafe-hours" className="text-[10px] font-bold text-ink-soft">
              ساعت کاری
            </label>
            <input
              id="cafe-hours"
              value={form.opening_hours}
              onChange={(event) =>
                setForm((current) => ({ ...current, opening_hours: event.target.value }))
              }
              maxLength={255}
              placeholder="هر روز ۱۲ تا ۲۳"
              className="w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-[11px] text-ink outline-none placeholder:text-ink-faint focus:border-primary focus:ring-4 focus:ring-primary/15"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="cafe-price" className="text-[10px] font-bold text-ink-soft">
              محدودهٔ قیمت
            </label>
            <input
              id="cafe-price"
              value={form.price_range}
              onChange={(event) =>
                setForm((current) => ({ ...current, price_range: event.target.value }))
              }
              maxLength={40}
              placeholder="۱۵۰ تا ۳۵۰ هزار تومان"
              className="w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-[11px] text-ink outline-none placeholder:text-ink-faint focus:border-primary focus:ring-4 focus:ring-primary/15"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="cafe-tags" className="text-[10px] font-bold text-ink-soft">
            برچسب‌های آشپزی
          </label>
          <input
            id="cafe-tags"
            value={form.cuisine_tags}
            onChange={(event) =>
              setForm((current) => ({ ...current, cuisine_tags: event.target.value }))
            }
            placeholder="ایرانی، سنتی، کباب"
            className="w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-[11px] text-ink outline-none placeholder:text-ink-faint focus:border-primary focus:ring-4 focus:ring-primary/15"
          />
          <p className="text-[10px] text-ink-faint">با ویرگول جدا کنید؛ حداکثر ۸ برچسب.</p>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="cafe-faq" className="text-[10px] font-bold text-ink-soft">
            پرسش‌های پرتکرار (هر خط: پرسش | پاسخ)
          </label>
          <textarea
            id="cafe-faq"
            value={form.faq}
            onChange={(event) =>
              setForm((current) => ({ ...current, faq: event.target.value }))
            }
            rows={3}
            placeholder={"پارکینگ دارید؟ | بله، پارکینگ اختصاصی داریم."}
            className="w-full resize-y rounded-xl border border-line bg-surface px-3 py-2.5 text-[11px] leading-6 text-ink outline-none placeholder:text-ink-faint focus:border-primary focus:ring-4 focus:ring-primary/15"
          />
        </div>
      </fieldset>

      {formError && (
        <p
          role="alert"
          className="rounded-xl border border-danger/25 bg-danger-soft px-3 py-2 text-[10px] font-bold text-danger"
        >
          {formError}
        </p>
      )}
    </>
  );

  return (
    <div className="min-h-screen overflow-x-clip pb-16">
      <header className="sticky top-0 z-40 border-b border-line/60 bg-canvas/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-2 px-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-primary text-on-primary shadow-md shadow-primary/25">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-black">پنل مدیریت سامانه</h1>
              <p className="hidden truncate text-[10px] text-ink-faint sm:block">
                {adminUsername ? `مدیر: ${adminUsername}` : "مدیر سامانه"}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <ThemeSwitcher />
            <button
              type="button"
              onClick={logout}
              aria-label="خروج از حساب"
              title="خروج از حساب"
              className="grid h-9 w-9 place-items-center rounded-full border border-line bg-surface text-ink-soft shadow-sm transition-colors hover:border-danger/40 hover:text-danger sm:h-10 sm:w-10"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-5 px-3 py-5 sm:px-4 sm:py-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wide text-primary">
              مدیریت کافه‌ها
            </p>
            <h2 className="mt-1 text-xl font-black">کافه‌ها و کاربران</h2>
            <p className="mt-1 max-w-lg text-[11px] leading-5 text-ink-soft">
              برای هر کافه یک کاربر بسازید؛ کد QR جداگانه ساخته می‌شود و با حذف
              کاربر، همان QR از کار می‌افتد.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-primary px-4 py-3 text-[11px] font-bold text-on-primary shadow-lg shadow-primary/20 transition-all hover:bg-primary-strong active:scale-[0.99]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            افزودن کافه
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {[
            { icon: Store, label: "کافه‌ها", value: stats.total },
            { icon: Power, label: "فعال", value: stats.active },
            { icon: UserRound, label: "کاربر", value: stats.owners },
            { icon: UtensilsCrossed, label: "آیتم منو", value: stats.items },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-2xl border border-line bg-surface p-3 shadow-card sm:p-3.5"
            >
              <span className="grid h-8 w-8 place-items-center rounded-xl bg-primary-soft text-primary">
                <item.icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <p className="mt-2 text-lg font-black tabular-nums">
                {formatNumber(item.value)}
              </p>
              <p className="text-[10px] text-ink-faint">{item.label}</p>
            </div>
          ))}
        </div>

        {loadingList && (
          <p className="flex items-center gap-1.5 text-[10px] text-ink-faint">
            <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            در حال به‌روزرسانی…
          </p>
        )}

        {/* نوار جست‌وجوی کافه‌ها */}
        <div className="relative">
          <Search
            className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="جست‌وجو بر اساس نام، نشانی، کاربر، شهر یا برچسب…"
            aria-label="جست‌وجوی کافه‌ها"
            className="w-full rounded-2xl border border-line bg-surface px-4 py-3 ps-10 text-[11px] text-ink shadow-card outline-none transition-colors placeholder:text-ink-faint focus:border-primary focus:ring-4 focus:ring-primary/15"
          />
          {searchQuery.trim() && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="پاک کردن جست‌وجو"
              className="absolute end-3 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-full text-ink-faint transition-colors hover:bg-surface-muted hover:text-ink"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {searchQuery.trim() && (
          <p className="text-[10px] text-ink-faint">
            {visibleRestaurants.length === 0
              ? "نتیجه‌ای یافت نشد."
              : `${formatNumber(visibleRestaurants.length)} کافه پیدا شد`}
          </p>
        )}

        {restaurants.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-line bg-surface-muted/40 p-8 text-center">
            <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-primary-soft text-primary">
              <Coffee className="h-5 w-5" aria-hidden="true" />
            </span>
            <h3 className="mt-3 text-sm font-black">هنوز کافه‌ای ساخته نشده</h3>
            <p className="mt-1 text-[11px] text-ink-faint">
              با دکمهٔ «افزودن کافه» اولین کافه و کاربرش را بسازید.
            </p>
          </div>
        ) : restaurants.length > 0 && visibleRestaurants.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-line bg-surface-muted/40 p-8 text-center">
            <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-surface-muted text-ink-faint">
              <Search className="h-5 w-5" aria-hidden="true" />
            </span>
            <h3 className="mt-3 text-sm font-black">نتیجه‌ای برای «{searchQuery.trim()}» نیست</h3>
            <p className="mt-1 text-[11px] text-ink-faint">
              عبارت دیگری را امتحان کنید یا دکمهٔ پاک‌کردن جست‌وجو را بزنید.
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {visibleRestaurants.map((cafe) => (
              <li
                key={cafe.id}
                className={cn(
                  "rounded-3xl border border-line bg-surface p-4 shadow-card",
                  !cafe.is_active && "opacity-75",
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="relative grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-2xl bg-primary-soft text-primary">
                      {cafe.logo_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={cafe.logo_url}
                          alt={`لوگوی ${cafe.name}`}
                          className="h-full w-full object-cover"
                          loading="lazy"
                        />
                      ) : (
                        <Coffee className="h-5 w-5" aria-hidden="true" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-black">
                        {cafe.label_word} {cafe.name}
                      </h3>
                      <p className="truncate text-[10px] text-ink-faint" dir="ltr">
                        /r/{cafe.slug}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={cn(
                        "rounded-full px-2 py-1 text-[9px] font-bold",
                        cafe.is_active
                          ? "bg-success-soft text-success"
                          : "bg-danger-soft text-danger",
                      )}
                    >
                      {cafe.is_active ? "فعال" : "غیرفعال"}
                    </span>
                    <Link
                      href={cafe.menu_path}
                      target="_blank"
                      rel="noreferrer"
                      className="grid h-8 w-8 place-items-center rounded-xl border border-line bg-surface-muted text-ink-soft transition-colors hover:border-primary/40 hover:text-primary"
                      aria-label={`مشاهدهٔ منوی ${cafe.name}`}
                      title="مشاهدهٔ منو"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                    <button
                      type="button"
                      onClick={() => setQrCafe(cafe)}
                      aria-label="کد QR"
                      title="کد QR"
                      className="grid h-8 w-8 place-items-center rounded-xl border border-line bg-surface-muted text-ink-soft transition-colors hover:border-primary/40 hover:text-primary"
                    >
                      <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(cafe)}
                      aria-label="ویرایش کافه"
                      title="ویرایش"
                      className="grid h-8 w-8 place-items-center rounded-xl border border-line bg-surface-muted text-ink-soft transition-colors hover:border-primary/40 hover:text-primary"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void toggleActive(cafe)}
                      disabled={busyId === cafe.id}
                      aria-label={cafe.is_active ? "غیرفعال‌کردن" : "فعال‌کردن"}
                      title={cafe.is_active ? "غیرفعال‌کردن" : "فعال‌کردن"}
                      className="grid h-8 w-8 place-items-center rounded-xl border border-line bg-surface-muted text-ink-soft transition-colors hover:border-warning/40 hover:text-warning disabled:opacity-50"
                    >
                      {busyId === cafe.id ? (
                        <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Power className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPurgeTarget(cafe);
                        setPurgeConfirm("");
                      }}
                      aria-label={`حذف کامل ${cafe.name} (غیرقابل بازگشت)`}
                      title="حذف کامل و برای همیشه"
                      className="grid h-8 w-8 place-items-center rounded-xl border border-danger/25 bg-danger-soft/40 text-danger transition-colors hover:border-danger/60 hover:bg-danger-soft"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="absolute -end-0.5 -top-0.5 h-2 w-2 rounded-full border-2 border-surface bg-danger" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(cafe)}
                      aria-label="غیرفعال‌کردن کافه"
                      title="غیرفعال‌کردن (قابل بازگشت)"
                      className="grid h-8 w-8 place-items-center rounded-xl border border-line bg-surface-muted text-ink-faint transition-colors hover:border-warning/40 hover:text-warning"
                    >
                      <Power className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <dl className="mt-3 grid grid-cols-2 gap-2 border-t border-line/60 pt-3 text-[10px] sm:grid-cols-4">
                  <div>
                    <dt className="text-ink-faint">کاربر پنل</dt>
                    <dd className="mt-0.5 font-bold" dir="ltr">
                      {cafe.owner_username ?? "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-faint">آیتم‌های منو</dt>
                    <dd className="mt-0.5 font-bold tabular-nums">
                      {formatNumber(cafe.item_count)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-faint">دسته‌بندی</dt>
                    <dd className="mt-0.5 font-bold tabular-nums">
                      {formatNumber(cafe.category_count)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-faint">وضعیت کاربر</dt>
                    <dd className="mt-0.5 font-bold">
                      {cafe.owner_is_active ? "اجازهٔ ورود دارد" : "بسته"}
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        )}

        {/* --- کلیدهای سرویس هوش مصنوعی --- */}
        <section className="rounded-3xl border border-line bg-surface p-4 shadow-card sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary-soft text-primary">
                  <KeyRound className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <h3 className="text-sm font-black">کلیدهای هوش مصنوعی</h3>
                  <p className="mt-0.5 text-[10px] leading-5 text-ink-soft">
                    پرسش مشتری هم‌زمان به همهٔ کلیدهای فعال فرستاده می‌شود و
                    سریع‌ترین پاسخ معتبر به او نمایش داده می‌شود.
                  </p>
                </div>
              </div>
              {!racingEnabled && (
                <p className="mt-2 rounded-xl border border-warning/30 bg-warning-soft px-2.5 py-2 text-[10px] font-bold leading-5 text-warning">
                  <CircleAlert className="ml-1 inline h-3.5 w-3.5" aria-hidden="true" />
                  فعلاً LLM_PROVIDER روی «mock» است؛ کلیدها فقط ذخیره می‌شوند و
                  در پرسش‌ها شرکت نمی‌کنند.
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={openKeyCreate}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-2xl border border-primary/40 bg-primary-soft px-3.5 py-2.5 text-[11px] font-bold text-primary transition-colors hover:bg-primary/15"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              افزودن کلید
            </button>
          </div>

          {loadingKeys ? (
            <p className="mt-3 flex items-center gap-1.5 text-[10px] text-ink-faint">
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              در حال دریافت کلیدها…
            </p>
          ) : llmKeys.length === 0 ? (
            <p className="mt-3 rounded-2xl border border-dashed border-line bg-surface-muted/40 p-4 text-center text-[10px] text-ink-faint">
              هنوز کلیدی ثبت نشده؛ با «افزودن کلید» اولین سرویس را اضافه کنید.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {llmKeys.map((item) => (
                <li
                  key={item.id}
                  className={cn(
                    "flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface-muted/40 px-3 py-2.5",
                    !item.is_active && "opacity-70",
                  )}
                >
                  <span
                    className={cn(
                      "h-2 w-2 shrink-0 rounded-full",
                      item.is_active ? "bg-success" : "bg-ink-faint",
                    )}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-ink">
                      {item.label || "بدون برچسب"}
                      <span className="rounded-full bg-surface px-1.5 py-0.5 text-[9px] font-bold text-ink-soft" dir="ltr">
                        {item.model || "مدل پیش‌فرض"}
                      </span>
                    </p>
                    <p className="mt-0.5 truncate text-[9px] text-ink-faint" dir="ltr">
                      {item.base_url} · {item.api_key_masked}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void toggleKey(item)}
                      disabled={keyBusy === item.id}
                      aria-label={item.is_active ? "غیرفعال‌کردن کلید" : "فعال‌کردن کلید"}
                      title={item.is_active ? "غیرفعال‌کردن" : "فعال‌کردن"}
                      className={cn(
                        "grid h-8 w-8 place-items-center rounded-xl border border-line bg-surface text-ink-soft transition-colors disabled:opacity-50",
                        item.is_active
                          ? "hover:border-warning/40 hover:text-warning"
                          : "hover:border-success/40 hover:text-success",
                      )}
                    >
                      {keyBusy === item.id ? (
                        <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Power className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => openKeyEdit(item)}
                      aria-label={`ویرایش کلید ${item.label || ""}`}
                      title="ویرایش کلید"
                      className="grid h-8 w-8 place-items-center rounded-xl border border-line bg-surface text-ink-soft transition-colors hover:border-primary/40 hover:text-primary"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void confirmKeyDelete(item)}
                      disabled={keyBusy === item.id}
                      aria-label={`حذف کلید ${item.label || ""}`}
                      title={pendingKeyDelete === item.id ? "دوباره بزنید تا حذف شود" : "حذف کلید"}
                      className={cn(
                        "grid h-8 w-8 place-items-center rounded-xl border text-[9px] font-bold transition-colors disabled:opacity-50",
                        pendingKeyDelete === item.id
                          ? "border-danger bg-danger-soft text-danger"
                          : "border-line bg-surface text-ink-soft hover:border-danger/40 hover:text-danger",
                      )}
                    >
                      {keyBusy === item.id ? (
                        <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : pendingKeyDelete === item.id ? (
                        "تایید؟"
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>

      {/* ساخت کافه */}
      <Modal
        open={showCreate}
        onClose={() => !saving && setShowCreate(false)}
        labelledBy="create-cafe-title"
        placement="sheet"
        className="sm:max-w-lg"
      >
        <form onSubmit={submitCreate}>
          <div className="border-b border-line/60 px-5 pb-3 pt-5 pe-14">
            <h2 id="create-cafe-title" className="text-sm font-black">
              افزودن کافه و کاربر
            </h2>
            <p className="mt-1 text-[10px] text-ink-faint">
              بعد از ساخت، کد QR همین کافه آمادهٔ چاپ است.
            </p>
          </div>
          <div className="space-y-3 px-5 py-4">{formFields}</div>
          <div className="sticky bottom-0 flex gap-2 border-t border-line/60 bg-surface/95 px-5 py-3.5 backdrop-blur">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-[11px] font-bold text-on-primary transition-colors hover:bg-primary-strong disabled:opacity-50"
            >
              {saving ? (
                <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Plus className="h-4 w-4" aria-hidden="true" />
              )}
              ساخت کافه
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              disabled={saving}
              className="rounded-xl border border-line bg-surface px-4 py-2.5 text-[11px] font-bold text-ink-soft transition-colors hover:bg-surface-muted disabled:opacity-50"
            >
              انصراف
            </button>
          </div>
        </form>
      </Modal>

      {/* ویرایش کافه */}
      <Modal
        open={editing !== null}
        onClose={() => !saving && setEditing(null)}
        labelledBy="edit-cafe-title"
        placement="sheet"
        className="sm:max-w-lg"
      >
        <form onSubmit={submitEdit}>
          <div className="border-b border-line/60 px-5 pb-3 pt-5 pe-14">
            <h2 id="edit-cafe-title" className="text-sm font-black">
              ویرایش {editing ? `${editing.label_word} ${editing.name}` : ""}
            </h2>
            <p className="mt-1 text-[10px] text-ink-faint">
              با تغییر نام کاربری یا رمز، نشست‌های قبلی آن کاربر بسته می‌شود.
            </p>
          </div>
          <div className="space-y-3 px-5 py-4">{formFields}</div>
          <div className="sticky bottom-0 flex gap-2 border-t border-line/60 bg-surface/95 px-5 py-3.5 backdrop-blur">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-[11px] font-bold text-on-primary transition-colors hover:bg-primary-strong disabled:opacity-50"
            >
              {saving ? (
                <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Check className="h-4 w-4" aria-hidden="true" />
              )}
              ذخیرهٔ تغییرات
            </button>
            <button
              type="button"
              onClick={() => setEditing(null)}
              disabled={saving}
              className="rounded-xl border border-line bg-surface px-4 py-2.5 text-[11px] font-bold text-ink-soft transition-colors hover:bg-surface-muted disabled:opacity-50"
            >
              انصراف
            </button>
          </div>
        </form>
      </Modal>

      {/* QR */}
      <Modal
        open={qrCafe !== null}
        onClose={() => setQrCafe(null)}
        labelledBy="qr-title"
        className="sm:max-w-sm"
      >
        <div className="p-6 text-center">
          <h2 id="qr-title" className="text-sm font-black">
            کد QR {qrCafe ? `${qrCafe.label_word} ${qrCafe.name}` : ""}
          </h2>
          <p className="mt-1 text-[10px] text-ink-faint">
            مشتری با اسکن این کد فقط منوی همین کافه را می‌بیند.
          </p>

          <div className="mx-auto mt-4 w-fit rounded-2xl border border-line bg-white p-3">
            {qrCafe && (
              <QRCodeSVG
                value={`${baseUrl}${qrCafe.menu_path}`}
                size={180}
                bgColor="#ffffff"
                fgColor="#111827"
                level="M"
              />
            )}
          </div>

          <p className="mt-3 break-all text-[10px] text-ink-faint" dir="ltr">
            {baseUrl}
            {qrCafe?.menu_path}
          </p>

          <div className="mt-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => qrCafe && void copyLink(qrCafe)}
              className="inline-flex items-center justify-center gap-1 rounded-xl border border-line bg-surface-muted px-3 py-2.5 text-[10px] font-bold text-ink-soft transition-colors hover:border-primary/40 hover:text-primary"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              کپی لینک
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center justify-center gap-1 rounded-xl border border-line bg-surface-muted px-3 py-2.5 text-[10px] font-bold text-ink-soft transition-colors hover:border-primary/40 hover:text-primary"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              پرینت
            </button>
          </div>

          {!qrCafe?.is_active && (
            <p className="mt-3 flex items-start gap-1.5 rounded-xl border border-warning/30 bg-warning-soft px-2.5 py-2 text-right text-[10px] font-bold leading-5 text-warning">
              <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              این کافه غیرفعال است؛ اسکن این کد فعلاً پیام «منو در دسترس نیست»
              نشان می‌دهد.
            </p>
          )}
        </div>
      </Modal>

      {/* حذف */}
      <Modal
        open={deleteTarget !== null}
        onClose={() => !deleting && setDeleteTarget(null)}
        labelledBy="delete-cafe-title"
        showClose={false}
        className="sm:max-w-sm"
      >
        <div className="p-5">
          <h2 id="delete-cafe-title" className="text-sm font-black">
            حذف {deleteTarget ? `${deleteTarget.label_word} ${deleteTarget.name}` : ""}؟
          </h2>
          <p className="mt-2 text-[11px] leading-6 text-ink-soft">
            با حذف، کافه و کاربرش غیرفعال می‌شوند: کد QR قبلی دیگر کار نمی‌کند و
            صاحب کافه نمی‌تواند وارد شود. داده‌ها پاک نمی‌شوند و بعداً می‌توانید
            کافه را دوباره فعال کنید.
          </p>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => void confirmDelete()}
              disabled={deleting}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-danger px-4 py-2.5 text-[11px] font-bold text-white transition-colors hover:bg-danger/90 disabled:opacity-50"
            >
              {deleting ? (
                <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              )}
              حذف کن
            </button>
            <button
              type="button"
              onClick={() => setDeleteTarget(null)}
              disabled={deleting}
              className="rounded-xl border border-line bg-surface px-4 py-2.5 text-[11px] font-bold text-ink-soft transition-colors hover:bg-surface-muted disabled:opacity-50"
            >
              انصراف
            </button>
          </div>
        </div>
      </Modal>

      {/* حذف کامل و برای همیشه (purge) */}
      <Modal
        open={purgeTarget !== null}
        onClose={() => !purging && setPurgeTarget(null)}
        labelledBy="purge-cafe-title"
        showClose={false}
        className="sm:max-w-md"
      >
        <div className="p-5">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-danger-soft text-danger">
              <Trash2 className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 id="purge-cafe-title" className="text-sm font-black text-danger">
                حذف کامل {purgeTarget ? `${purgeTarget.label_word} ${purgeTarget.name}` : ""}
              </h2>
              <p className="mt-1 text-[11px] leading-6 text-ink-soft">
                این عمل <strong className="text-danger">غیرقابل بازگشت</strong> است: منوی کامل، تصاویر،
                حساب صاحب کافه و نشست‌های او برای همیشه حذف می‌شوند و دیگر نمی‌توانید
                کافه را بازیابی کنید.
              </p>
            </div>
          </div>

          <div className="mt-4 rounded-2xl border border-danger/25 bg-danger-soft/40 p-3">
            <p className="text-[11px] font-bold text-danger">
              برای تأیید، نام دقیق مجموعه را تایپ کنید:
            </p>
            <input
              type="text"
              value={purgeConfirm}
              onChange={(event) => setPurgeConfirm(event.target.value)}
              disabled={purging}
              placeholder={purgeTarget?.name ?? ""}
              dir="rtl"
              className="mt-2 w-full rounded-xl border border-danger/30 bg-surface px-3 py-2.5 text-[11px] text-ink outline-none placeholder:text-ink-faint focus:border-danger focus:ring-4 focus:ring-danger/15 disabled:opacity-60"
              aria-label="نام مجموعه برای تأیید حذف کامل"
              autoFocus
            />
          </div>

          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => void confirmPurge()}
              disabled={purging || purgeConfirm.trim() !== (purgeTarget?.name ?? "")}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-danger px-4 py-2.5 text-[11px] font-bold text-white transition-colors hover:bg-danger/90 disabled:opacity-40"
            >
              {purging ? (
                <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              )}
              {purging ? "در حال حذف…" : "حذف کامل برای همیشه"}
            </button>
            <button
              type="button"
              onClick={() => setPurgeTarget(null)}
              disabled={purging}
              className="rounded-xl border border-line bg-surface px-4 py-2.5 text-[11px] font-bold text-ink-soft transition-colors hover:bg-surface-muted disabled:opacity-50"
            >
              انصراف
            </button>
          </div>
        </div>
      </Modal>

      {/* افزودن/ویرایش کلید هوش مصنوعی */}
      <Modal
        open={keyModalOpen}
        onClose={() => !keySaving && setKeyModalOpen(false)}
        labelledBy="llm-key-title"
        className="sm:max-w-md"
      >
        <form onSubmit={submitKey} className="p-5">
          <h2 id="llm-key-title" className="text-sm font-black">
            {keyEditing ? "ویرایش کلید" : "افزودن کلید هوش مصنوعی"}
          </h2>
          <p className="mt-1 text-[10px] leading-5 text-ink-soft">
            هر اتصال شامل نشانی سرویس، کلید API و مدل است؛ همهٔ سرویس‌های سازگار
            با OpenAI پشتیبانی می‌شوند.
          </p>

          <div className="mt-4 space-y-3">
            <div className="space-y-1.5">
              <label htmlFor="key-label" className="text-[10px] font-bold text-ink-soft">
                برچسب (اختیاری)
              </label>
              <input
                id="key-label"
                type="text"
                value={keyForm.label}
                onChange={(event) => setKeyForm((f) => ({ ...f, label: event.target.value }))}
                maxLength={60}
                disabled={keySaving}
                placeholder="مثلاً: gapgpt"
                className="w-full rounded-xl border border-line bg-surface-muted px-3 py-2.5 text-[11px] text-ink outline-none placeholder:text-ink-faint focus:border-primary focus:ring-4 focus:ring-primary/15 disabled:opacity-60"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="key-url" className="text-[10px] font-bold text-ink-soft">
                نشانی سرویس (Base URL)
              </label>
              <input
                id="key-url"
                type="text"
                required
                value={keyForm.base_url}
                onChange={(event) => setKeyForm((f) => ({ ...f, base_url: event.target.value }))}
                maxLength={255}
                disabled={keySaving}
                placeholder="https://api.gapgpt.app/v1"
                dir="ltr"
                className="w-full rounded-xl border border-line bg-surface-muted px-3 py-2.5 text-left text-[11px] text-ink outline-none placeholder:text-ink-faint focus:border-primary focus:ring-4 focus:ring-primary/15 disabled:opacity-60"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="key-secret" className="text-[10px] font-bold text-ink-soft">
                کلید API {keyEditing && "(خالی یعنی همان قبلی بماند)"}
              </label>
              <input
                id="key-secret"
                type="password"
                required={!keyEditing}
                value={keyForm.api_key}
                onChange={(event) => setKeyForm((f) => ({ ...f, api_key: event.target.value }))}
                maxLength={255}
                disabled={keySaving}
                placeholder="sk-..."
                dir="ltr"
                autoComplete="new-password"
                className="w-full rounded-xl border border-line bg-surface-muted px-3 py-2.5 text-left text-[11px] text-ink outline-none placeholder:text-ink-faint focus:border-primary focus:ring-4 focus:ring-primary/15 disabled:opacity-60"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="key-model" className="text-[10px] font-bold text-ink-soft">
                نام مدل (اختیاری)
              </label>
              <input
                id="key-model"
                type="text"
                value={keyForm.model}
                onChange={(event) => setKeyForm((f) => ({ ...f, model: event.target.value }))}
                maxLength={100}
                disabled={keySaving}
                placeholder="gpt-4o-mini"
                dir="ltr"
                className="w-full rounded-xl border border-line bg-surface-muted px-3 py-2.5 text-left text-[11px] text-ink outline-none placeholder:text-ink-faint focus:border-primary focus:ring-4 focus:ring-primary/15 disabled:opacity-60"
              />
            </div>
          </div>

          {keyError && (
            <p className="mt-3 flex items-start gap-1.5 rounded-xl border border-danger/25 bg-danger-soft px-2.5 py-2 text-[10px] font-bold leading-5 text-danger">
              <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {keyError}
            </p>
          )}

          <div className="mt-4 flex gap-2">
            <button
              type="submit"
              disabled={keySaving}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-[11px] font-bold text-on-primary transition-colors hover:bg-primary-strong disabled:opacity-50"
            >
              {keySaving && (
                <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
              )}
              ذخیره
            </button>
            <button
              type="button"
              onClick={() => setKeyModalOpen(false)}
              disabled={keySaving}
              className="rounded-xl border border-line bg-surface px-4 py-2.5 text-[11px] font-bold text-ink-soft transition-colors hover:bg-surface-muted disabled:opacity-50"
            >
              انصراف
            </button>
          </div>
        </form>
      </Modal>

      <ToastViewport toasts={toasts} onDismiss={dismiss} />
    </div>
  );
}
