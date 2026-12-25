import Link from "next/link";
import { QrCode, ShieldCheck, UtensilsCrossed } from "lucide-react";

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-5 py-12 text-center">
      <div className="mb-6 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#4a2c1d] text-amber-50 shadow-md">
        <UtensilsCrossed className="h-8 w-8" />
      </div>
      <p className="text-xs font-bold uppercase tracking-widest text-[#b45309]">
        OTOSolutions
      </p>
      <h1 className="mt-1 text-2xl font-bold tracking-tight text-stone-900 sm:text-3xl">
        OTOSolutions Cafe
      </h1>
      <p className="mt-2.5 text-sm leading-relaxed text-stone-600">
        Welcome! Scan the <span className="font-semibold text-stone-900">QR code</span>{" "}
        attached to your table to browse our digital menu and order directly.
      </p>

      <div className="mt-8 w-full rounded-2xl border border-[#e7e0d6] bg-white p-5 text-left shadow-sm">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#f4efe6] text-[#4a2c1d]">
            <QrCode className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-stone-900">How table ordering works</p>
            <ol className="mt-2 list-inside list-decimal space-y-1.5 text-xs text-stone-600">
              <li>Scan the QR code on your cafe table</li>
              <li>Browse items, customize, and place your order</li>
              <li>Freshly prepared in 10–15 mins • Pay at counter</li>
            </ol>
          </div>
        </div>
      </div>

      <div className="mt-8 flex items-center gap-2 text-xs text-stone-500">
        <ShieldCheck className="h-4 w-4" />
        <Link href="/admin" className="font-medium underline hover:text-stone-900">
          Cafe Staff &amp; Admin Portal
        </Link>
      </div>
    </main>
  );
}
