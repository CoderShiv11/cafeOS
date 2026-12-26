"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Clock,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { useCart } from "@/components/customer/CartContext";
import { FoodImage } from "@/components/ui/FoodImage";
import { useToast } from "@/components/ui/ToastProvider";
import { formatPaise } from "@/lib/business/money";
import { useCafeOpenStatus } from "@/lib/hooks/useCafeOpenStatus";
import { useTablePermission } from "@/lib/hooks/useTablePermission";

export interface MenuCategoryDto {
  id: string;
  name: string;
  description: string;
}

export interface MenuItemDto {
  id: string;
  category_id: string;
  name: string;
  description: string;
  price_paise: number;
  image_url: string | null;
  is_available: boolean;
}

export interface MenuPageInitialData {
  categories: MenuCategoryDto[];
  items: MenuItemDto[];
  session: {
    tableNumber: string;
    tableDisplayName: string;
  } | null;
  cafe: {
    cafeName: string;
    logoUrl: string | null;
  } | null;
  openStatus: {
    isOpen: boolean;
    canOrder: boolean;
    message: string;
    nextOpeningText: string | null;
  } | null;
}

export function MenuClient({
  categories,
  items: menuItems,
  session: verifiedTable,
  cafe,
  openStatus,
}: MenuPageInitialData) {
  const { items: cartItems, totalItems, totalPaise, addItem, updateQuantity } = useCart();
  const { showToast } = useToast();
  const [selectedCategory, setSelectedCategory] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [activeItem, setActiveItem] = useState<MenuItemDto | null>(null);
  const [modalQty, setModalQty] = useState(1);
  const [modalNotes, setModalNotes] = useState("");

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (selectedCategory !== "ALL" && item.category_id !== selectedCategory) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
      );
    });
  }, [menuItems, selectedCategory, search]);

  const getCartQtyForItem = (menuItemId: string) =>
    cartItems
      .filter((c) => c.menuItemId === menuItemId)
      .reduce((sum, c) => sum + c.quantity, 0);

  const openModal = (item: MenuItemDto) => {
    setActiveItem(item);
    setModalQty(1);
    setModalNotes("");
  };

  const handleQuickAdd = (item: MenuItemDto) => {
    addItem({
      menuItemId: item.id,
      name: item.name,
      pricePaise: item.price_paise,
      imageUrl: item.image_url,
      specialInstructions: "",
    });
    showToast(`Added ${item.name} to cart`, "success");
  };

  const handleModalAdd = () => {
    if (!activeItem) return;
    addItem({
      menuItemId: activeItem.id,
      name: activeItem.name,
      pricePaise: activeItem.price_paise,
      imageUrl: activeItem.image_url,
      quantity: modalQty,
      specialInstructions: modalNotes,
    });
    showToast(`Added ${modalQty} × ${activeItem.name}`, "success");
    setActiveItem(null);
  };

  const { canOrder, closedMessage } = useCafeOpenStatus(
    openStatus?.canOrder ?? false,
    openStatus?.message ?? null
  );
  const permission = useTablePermission(Boolean(verifiedTable));

  return (
    <div className="min-h-screen pb-28">
      {/* Sticky Header (solid on mobile for smooth scrolling, blur on md+) */}
      <header className="sticky top-0 z-20 border-b border-[#e7e0d6] bg-[#faf7f2] md:bg-[#faf7f2]/95 md:backdrop-blur">
        <div className="mx-auto max-w-5xl px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#4a2c1d] text-amber-50 shadow-sm">
                <UtensilsCrossed className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h1 className="truncate text-base font-bold leading-tight text-stone-900 sm:text-lg">
                  {cafe?.cafeName ?? "OTOSolutions Cafe"}
                </h1>
                {verifiedTable ? (
                  <p className="truncate text-xs font-semibold text-emerald-700">
                    {verifiedTable.tableDisplayName} (#{verifiedTable.tableNumber})
                  </p>
                ) : (
                  <p className="truncate text-xs font-medium text-rose-700">
                    View-only • Scan table QR to order
                  </p>
                )}
              </div>
            </div>

            {totalItems > 0 && (
              <Link
                href="/cart"
                className="flex min-h-[40px] shrink-0 items-center gap-2 rounded-xl bg-[#4a2c1d] px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#382014]"
              >
                <ShoppingBag className="h-4 w-4" />
                <span>
                  {totalItems} • {formatPaise(totalPaise)}
                </span>
              </Link>
            )}
          </div>

          {/* Search & Category Row */}
          <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search coffee, snacks, desserts..."
                className="min-h-[42px] w-full rounded-xl border border-[#e7e0d6] bg-white py-2 pl-9 pr-3 text-sm text-stone-900 placeholder:text-stone-400 focus:border-[#4a2c1d] focus:outline-none"
              />
            </div>

            <div className="no-scrollbar flex gap-2 overflow-x-auto pb-0.5 sm:flex-1">
              <button
                onClick={() => setSelectedCategory("ALL")}
                className={`min-h-[38px] shrink-0 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                  selectedCategory === "ALL"
                    ? "bg-[#4a2c1d] text-white shadow-sm"
                    : "border border-[#e7e0d6] bg-white text-stone-700 hover:bg-[#f4efe6]"
                }`}
              >
                All
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`min-h-[38px] shrink-0 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                    selectedCategory === cat.id
                      ? "bg-[#4a2c1d] text-white shadow-sm"
                      : "border border-[#e7e0d6] bg-white text-stone-700 hover:bg-[#f4efe6]"
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      {/* Status Banners */}
      <div className="mx-auto max-w-5xl space-y-3 px-4 pt-4">
        {!verifiedTable && (
          <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs font-medium text-rose-900">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              You are browsing in view-only mode. To place an order, please scan the QR
              code on your table.
            </p>
          </div>
        )}

        {!canOrder && (
          <div className="flex items-start gap-2.5 rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
            <Clock className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">
                {closedMessage ?? "Cafe is currently not accepting orders."}
              </p>
            </div>
          </div>
        )}

        {verifiedTable && permission.status !== "approved" && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
            <div>
              {permission.status === "pending" ? (
                <p className="font-semibold">
                  Waiting for staff approval (
                  {Math.floor(permission.secondsRemaining / 60)}m{" "}
                  {String(permission.secondsRemaining % 60).padStart(2, "0")}s)
                </p>
              ) : permission.status === "rejected" ? (
                <p className="font-semibold text-rose-900">
                  Staff did not approve this request. Please ask a staff member.
                </p>
              ) : permission.status === "expired" ? (
                <p className="font-semibold">
                  Request timed out. Please ask a staff member or try again.
                </p>
              ) : (
                <p className="font-semibold">
                  Tap &quot;Request permission&quot; so staff can approve your table for ordering.
                </p>
              )}
              {permission.requestError && (
                <p className="mt-1 font-medium text-rose-800">
                  {permission.requestError}
                </p>
              )}
            </div>

            {permission.status !== "pending" &&
              permission.status !== "loading" &&
              permission.attemptsRemaining > 0 && (
                <button
                  type="button"
                  disabled={permission.requesting}
                  onClick={() => void permission.requestPermission()}
                  className="min-h-[40px] rounded-xl bg-[#4a2c1d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#382014] disabled:opacity-50"
                >
                  {permission.requesting
                    ? "Requesting..."
                    : `Request permission (${permission.attemptsRemaining} left)`}
                </button>
              )}
          </div>
        )}
      </div>

      {/* Menu Grid */}
      <main className="mx-auto max-w-5xl px-4 pt-4">
        {filteredItems.length === 0 ? (
          <div className="rounded-2xl border border-[#e7e0d6] bg-white p-10 text-center shadow-sm">
            <p className="text-sm font-semibold text-stone-800">No menu items found</p>
            <p className="mt-1 text-xs text-stone-500">
              Try clearing your search or switching categories.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredItems.map((item, idx) => {
              const qtyInCart = getCartQtyForItem(item.id);
              return (
                <article
                  key={item.id}
                  className={`group flex flex-col overflow-hidden rounded-2xl border border-[#e7e0d6] bg-white shadow-sm transition hover:shadow-md ${
                    !item.is_available ? "opacity-65" : ""
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => item.is_available && openModal(item)}
                    className="relative w-full text-left focus:outline-none"
                  >
                    <FoodImage
                      src={item.image_url}
                      alt={item.name}
                      aspect="4/3"
                      priority={idx < 3}
                    />
                    {!item.is_available && (
                      <span className="absolute right-3 top-3 rounded-full bg-stone-900/80 px-2.5 py-1 text-[11px] font-semibold text-white">
                        Unavailable
                      </span>
                    )}
                  </button>

                  <div className="flex flex-1 flex-col justify-between p-4">
                    <div
                      onClick={() => item.is_available && openModal(item)}
                      className="cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <h2 className="text-base font-bold text-stone-900 line-clamp-1">
                          {item.name}
                        </h2>
                        <span className="shrink-0 text-base font-bold text-[#4a2c1d]">
                          {formatPaise(item.price_paise)}
                        </span>
                      </div>
                      {item.description && (
                        <p className="mt-1 text-xs leading-relaxed text-stone-600 line-clamp-2">
                          {item.description}
                        </p>
                      )}
                    </div>

                    <div className="mt-4 flex items-center justify-between gap-2 border-t border-[#f4efe6] pt-3">
                      {!item.is_available ? (
                        <span className="text-xs font-semibold text-rose-700">
                          Currently Unavailable
                        </span>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => openModal(item)}
                            className="min-h-[36px] text-xs font-semibold text-stone-600 underline hover:text-stone-900"
                          >
                            Customize / Notes
                          </button>

                          {qtyInCart > 0 ? (
                            <div className="flex items-center gap-2 rounded-xl border border-[#4a2c1d]/25 bg-[#f4efe6] px-2.5 py-1.5">
                              <button
                                type="button"
                                aria-label="Decrease quantity"
                                onClick={() => updateQuantity(item.id, "", -1)}
                                className="flex h-7 w-7 items-center justify-center rounded-lg text-[#4a2c1d] hover:bg-white"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <span className="min-w-[1.25rem] text-center text-sm font-bold text-[#4a2c1d]">
                                {qtyInCart}
                              </span>
                              <button
                                type="button"
                                aria-label="Increase quantity"
                                onClick={() => handleQuickAdd(item)}
                                className="flex h-7 w-7 items-center justify-center rounded-lg text-[#4a2c1d] hover:bg-white"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={!canOrder || !verifiedTable}
                              onClick={() => handleQuickAdd(item)}
                              className="min-h-[40px] rounded-xl bg-[#4a2c1d] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#382014] active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-stone-300"
                            >
                              Add +
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Sticky Bottom Cart Bar */}
      {totalItems > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#e7e0d6] bg-white p-3 shadow-[0_-4px_20px_rgba(0,0,0,0.06)]">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-stone-500">
                {totalItems} {totalItems === 1 ? "item" : "items"} in cart
              </p>
              <p className="text-base font-bold text-stone-900">
                {formatPaise(totalPaise)}
              </p>
            </div>
            <Link
              href="/cart"
              className="flex min-h-[44px] items-center rounded-xl bg-[#4a2c1d] px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#382014]"
            >
              Review Order →
            </Link>
          </div>
        </div>
      )}

      {/* Food Details Modal */}
      {activeItem && (
        <div
          className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          onClick={() => setActiveItem(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-fade-up max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-5 shadow-xl sm:rounded-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-lg font-bold text-stone-900">{activeItem.name}</h2>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setActiveItem(null)}
                className="rounded-xl p-1.5 text-stone-500 hover:bg-[#f4efe6]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {activeItem.image_url && (
              <div className="mt-3 overflow-hidden rounded-2xl">
                <FoodImage
                  src={activeItem.image_url}
                  alt={activeItem.name}
                  aspect="auto"
                  priority
                />
              </div>
            )}

            {activeItem.description && (
              <p className="mt-3 text-sm leading-relaxed text-stone-600">
                {activeItem.description}
              </p>
            )}
            <p className="mt-2 text-lg font-bold text-[#4a2c1d]">
              {formatPaise(activeItem.price_paise)}
            </p>

            <div className="mt-4">
              <label className="block text-xs font-semibold text-stone-700">
                Special Instructions (optional)
              </label>
              <textarea
                rows={2}
                maxLength={300}
                value={modalNotes}
                onChange={(e) => setModalNotes(e.target.value)}
                placeholder="e.g., Less sugar, extra hot, no ice"
                className="mt-1.5 w-full rounded-xl border border-[#e7e0d6] p-3 text-sm focus:border-[#4a2c1d] focus:outline-none"
              />
            </div>

            <div className="mt-5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 rounded-xl border border-[#e7e0d6] bg-[#faf7f2] px-3 py-2">
                <button
                  type="button"
                  aria-label="Decrease modal quantity"
                  onClick={() => setModalQty((q) => Math.max(1, q - 1))}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-700 hover:bg-white"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="min-w-[1.5rem] text-center text-sm font-bold">
                  {modalQty}
                </span>
                <button
                  type="button"
                  aria-label="Increase modal quantity"
                  onClick={() => setModalQty((q) => Math.min(50, q + 1))}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-700 hover:bg-white"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>

              <button
                type="button"
                disabled={!canOrder || !verifiedTable}
                onClick={handleModalAdd}
                className="min-h-[46px] flex-1 rounded-xl bg-[#4a2c1d] py-3 text-sm font-semibold text-white shadow-sm hover:bg-[#382014] disabled:bg-stone-300"
              >
                Add {formatPaise(activeItem.price_paise * modalQty)}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
