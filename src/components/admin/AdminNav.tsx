"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BarChart3,
  ClipboardList,
  LogOut,
  QrCode,
  Settings,
  ShieldCheck,
  UtensilsCrossed,
} from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

const NAV_ITEMS = [
  { href: "/admin", label: "Orders", icon: ClipboardList },
  { href: "/admin/menu", label: "Menu", icon: UtensilsCrossed },
  { href: "/admin/tables", label: "Tables", icon: QrCode },
  { href: "/admin/settings", label: "Settings", icon: Settings },
  { href: "/admin/reports", label: "Reports", icon: BarChart3 },
  { href: "/admin/security", label: "Security", icon: ShieldCheck },
];

export function AdminNav({ adminName }: { adminName: string }) {
  const pathname = usePathname();
  const router = useRouter();

  const handleSignOut = async () => {
    await fetch("/api/admin/auth/logout", { method: "POST" }).catch(() => null);
    const supabase = createSupabaseBrowserClient();
    await supabase.auth.signOut();
    router.replace("/admin/login");
    router.refresh();
  };

  return (
    <>
      <header className="no-print sticky top-0 z-30 border-b border-[#e7e0d6] bg-white md:bg-white/95 md:backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-6">
            <Link
              href="/admin"
              className="flex items-center gap-2.5 font-bold text-stone-900"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#4a2c1d] text-xs font-bold text-white shadow-sm">
                OS
              </span>
              <span className="text-sm sm:text-base">CafeOS Admin</span>
            </Link>

            <nav className="hidden items-center gap-1 md:flex">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active =
                  item.href === "/admin"
                    ? pathname === "/admin"
                    : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                      active
                        ? "bg-[#4a2c1d] text-white shadow-sm"
                        : "text-stone-600 hover:bg-[#f4efe6] hover:text-stone-900"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="hidden text-xs font-medium text-stone-600 sm:inline">
              {adminName}
            </span>
            <button
              onClick={handleSignOut}
              className="flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#e7e0d6] px-3 py-1.5 text-xs font-semibold text-stone-700 hover:bg-[#f4efe6]"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Admin mobile navigation"
        className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-[#e7e0d6] bg-white md:hidden"
      >
        <div className="grid grid-cols-6">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/admin"
                ? pathname === "/admin"
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 px-0.5 py-1.5 text-[10px] font-semibold transition sm:text-[11px] ${
                  active ? "text-[#4a2c1d]" : "text-stone-500"
                }`}
              >
                <span
                  className={`flex h-7 w-9 items-center justify-center rounded-full ${
                    active ? "bg-[#f4efe6]" : ""
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <span className="truncate max-w-full">{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
