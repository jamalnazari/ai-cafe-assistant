"use client";

import NextImage from "next/image";
import Link from "next/link";
import {
  Coffee,
  ExternalLink,
  LoaderCircle,
  LogOut,
  Palette,
  QrCode,
  Store,
  UtensilsCrossed,
} from "lucide-react";

import ThemeSwitcher from "@/components/theme-switcher";
import { cn } from "@/lib/cn";
import { formatNumber, restaurantInitial } from "@/lib/format";

/** بخش‌های اصلی پنل صاحب مجموعه؛ ترتیب نمایش در ناوبری همین است. */
export type DashboardTabId = "menu" | "brand" | "contact" | "qr";

export const DASHBOARD_TABS: ReadonlyArray<{
  id: DashboardTabId;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "menu", label: "مدیریت منو", hint: "دسته‌بندی‌ها و آیتم‌ها", icon: UtensilsCrossed },
  { id: "brand", label: "هویت و ظاهر", hint: "نام، لوگو و تم صفحهٔ مشتری", icon: Palette },
  { id: "contact", label: "تماس و معرفی", hint: "آدرس، تلفن و معرفی مجموعه", icon: Store },
  { id: "qr", label: "کد QR میزها", hint: "چاپ کد دسترسی سریع به منو", icon: QrCode },
];

/** عنوان و توضیح سربرگ صفحه برای هر بخش؛ تنها h1 صفحه از همین‌جا می‌آید. */
export const DASHBOARD_TAB_META: Record<
  DashboardTabId,
  { title: string; description: string }
> = {
  menu: {
    title: "مدیریت منو",
    description:
      "دسته‌بندی‌ها و آیتم‌ها را همین‌جا مدیریت کنید؛ تغییرات همان لحظه در منوی مشتری دیده می‌شود.",
  },
  brand: {
    title: "هویت و ظاهر",
    description:
      "نام، لوگو، پس‌زمینه و تم پیش‌فرض صفحه‌ای را که مشتری می‌بیند تنظیم کنید.",
  },
  contact: {
    title: "تماس و معرفی",
    description:
      "اطلاعات تماس، ساعات کاری و معرفی مجموعه؛ دستیار هوشمند هم از همین اطلاعات پاسخ می‌دهد.",
  },
  qr: {
    title: "کد QR میزها",
    description:
      "این کد را چاپ و روی میزها قرار دهید تا مشتری بدون نصب اپلیکیشن منو را باز کند.",
  },
};

type DashboardNavigationProps = {
  activeTab: DashboardTabId;
  onSelect: (tab: DashboardTabId) => void;
  itemCount: number;
  restaurantName: string | null;
  restaurantLabel?: string | null;
  logoUrl?: string | null;
  ownerLabel: string;
  restaurantSlug: string;
  loggingOut: boolean;
  onLogout: () => void;
};

/**
 * محتوای مشترک ناوبری پنل: در دسکتاپ داخل سایدبار ثابت و در موبایل داخل
 * کشوی همبرگری رندر می‌شود تا هر دو نما دقیقاً یک ساختار و رفتار داشته باشند.
 */
export default function DashboardNavigation({
  activeTab,
  onSelect,
  itemCount,
  restaurantName,
  restaurantLabel,
  logoUrl,
  ownerLabel,
  restaurantSlug,
  loggingOut,
  onLogout,
}: DashboardNavigationProps) {
  const cafeName = restaurantName
    ? `${restaurantLabel ?? "کافه"} ${restaurantName}`
    : "پنل مدیریت";

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* برند مجموعه */}
      <div className="flex items-center gap-3 border-b border-line/60 px-5 pb-5 pt-6">
        <span className="relative grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-2xl bg-primary text-on-primary shadow-md shadow-primary/25">
          {logoUrl ? (
            <NextImage
              src={logoUrl}
              alt="لوگوی کافه"
              fill
              unoptimized
              className="object-cover"
            />
          ) : (
            <Coffee className="h-6 w-6" aria-hidden="true" />
          )}
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-black">{cafeName}</p>
          <p
            className="mt-0.5 truncate text-[10px] text-ink-faint"
            dir="ltr"
            title={ownerLabel}
          >
            {ownerLabel}
          </p>
        </div>
      </div>

      {/* ناوبری اصلی */}
      <nav aria-label="ناوبری اصلی پنل" className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
        <p className="px-2 pb-2 text-[10px] font-bold tracking-wide text-ink-faint">
          ناوبری پنل
        </p>
        <ul className="space-y-1">
          {DASHBOARD_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <li key={tab.id}>
                <button
                  type="button"
                  onClick={() => onSelect(tab.id)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-right transition-colors",
                    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                    active
                      ? "bg-primary text-on-primary shadow-md shadow-primary/25"
                      : "text-ink-soft hover:bg-surface-muted hover:text-ink",
                  )}
                >
                  <tab.icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-bold">{tab.label}</span>
                    <span
                      className={cn(
                        "mt-0.5 block truncate text-[10px]",
                        active ? "text-on-primary/75" : "text-ink-faint",
                      )}
                    >
                      {tab.hint}
                    </span>
                  </span>
                  {tab.id === "menu" && (
                    <span
                      className={cn(
                        "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-black tabular-nums",
                        active
                          ? "bg-white/20 text-on-primary"
                          : "bg-primary-soft text-primary",
                      )}
                    >
                      {formatNumber(itemCount)}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>

        <p className="px-2 pb-2 pt-5 text-[10px] font-bold tracking-wide text-ink-faint">
          دسترسی سریع
        </p>
        <Link
          href={`/r/${restaurantSlug}`}
          target="_blank"
          rel="noreferrer"
          className="flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 text-xs font-bold text-ink-soft transition-colors hover:bg-surface-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <ExternalLink className="h-5 w-5 shrink-0" aria-hidden="true" />
          مشاهدهٔ منوی مشتری
        </Link>
        <div className="flex min-h-11 items-center justify-between gap-2 px-3 py-1">
          <span className="text-xs font-bold text-ink-soft">تم ظاهری پنل</span>
          <ThemeSwitcher showLabel={false} variant="ghost" />
        </div>
      </nav>

      {/* حساب کاربر و خروج */}
      <div className="border-t border-line/60 p-4">
        <div className="flex items-center gap-3 px-1">
          <span
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary-soft text-sm font-black text-primary"
            aria-hidden="true"
          >
            {restaurantInitial(ownerLabel)}
          </span>
          <div className="min-w-0">
            <p className="truncate text-[11px] font-bold">حساب صاحب مجموعه</p>
            <p className="truncate text-[10px] text-ink-faint" dir="ltr" title={ownerLabel}>
              {ownerLabel}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          disabled={loggingOut}
          className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-line bg-surface px-3 text-xs font-bold text-ink-soft transition-colors hover:border-danger/40 hover:text-danger focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50"
        >
          {loggingOut ? (
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <LogOut className="h-4 w-4" aria-hidden="true" />
          )}
          خروج از حساب
        </button>
      </div>
    </div>
  );
}
