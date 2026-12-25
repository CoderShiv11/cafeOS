"use client";

import React, { createContext, useContext, useEffect, useMemo, useState } from "react";

export interface CartItem {
  menuItemId: string;
  name: string;
  pricePaise: number;
  imageUrl: string | null;
  quantity: number;
  specialInstructions: string;
}

interface CartContextValue {
  items: CartItem[];
  totalItems: number;
  totalPaise: number;
  addItem: (item: Omit<CartItem, "quantity"> & { quantity?: number }) => void;
  updateQuantity: (menuItemId: string, specialInstructions: string, delta: number) => void;
  removeItem: (menuItemId: string, specialInstructions: string) => void;
  clearCart: () => void;
}

const CartContext = createContext<CartContextValue | null>(null);
const STORAGE_KEY = "cafeos_cart_v1";

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setItems(parsed);
      }
    } catch {
      // Ignore storage errors
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      // Ignore storage errors
    }
  }, [items, hydrated]);

  const value = useMemo<CartContextValue>(() => {
    const totalItems = items.reduce((sum, i) => sum + i.quantity, 0);
    const totalPaise = items.reduce((sum, i) => sum + i.pricePaise * i.quantity, 0);

    return {
      items,
      totalItems,
      totalPaise,
      addItem: (incoming) => {
        const qty = Math.max(1, Math.min(50, incoming.quantity ?? 1));
        const instr = (incoming.specialInstructions ?? "").trim().slice(0, 300);
        setItems((prev) => {
          const idx = prev.findIndex(
            (x) => x.menuItemId === incoming.menuItemId && x.specialInstructions === instr
          );
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = {
              ...next[idx],
              quantity: Math.min(50, next[idx].quantity + qty),
            };
            return next;
          }
          return [
            ...prev,
            {
              menuItemId: incoming.menuItemId,
              name: incoming.name,
              pricePaise: incoming.pricePaise,
              imageUrl: incoming.imageUrl,
              quantity: qty,
              specialInstructions: instr,
            },
          ];
        });
      },
      updateQuantity: (menuItemId, specialInstructions, delta) => {
        setItems((prev) =>
          prev
            .map((item) => {
              if (
                item.menuItemId === menuItemId &&
                item.specialInstructions === specialInstructions
              ) {
                const nextQty = item.quantity + delta;
                return nextQty <= 0 ? null : { ...item, quantity: Math.min(50, nextQty) };
              }
              return item;
            })
            .filter(Boolean) as CartItem[]
        );
      },
      removeItem: (menuItemId, specialInstructions) => {
        setItems((prev) =>
          prev.filter(
            (item) =>
              !(
                item.menuItemId === menuItemId &&
                item.specialInstructions === specialInstructions
              )
          )
        );
      },
      clearCart: () => setItems([]),
    };
  }, [items]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
