"use client";

import { useCallback, useEffect, useState } from "react";
import { Pencil, Plus, Trash2, Upload, X } from "lucide-react";
import { FoodImage } from "@/components/ui/FoodImage";
import { useToast } from "@/components/ui/ToastProvider";
import { formatPaise, rupeesToPaise } from "@/lib/business/money";
import { formatBytes, optimizeFoodImage } from "@/lib/media/image-optimizer";
import type { Category, MenuItem } from "@/types/database";

export default function AdminMenuPage() {
  const { showToast } = useToast();
  const [categories, setCategories] = useState<Category[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [catName, setCatName] = useState("");
  const [catSort, setCatSort] = useState("0");

  const [itemName, setItemName] = useState("");
  const [itemCatId, setItemCatId] = useState("");
  const [itemPriceRupees, setItemPriceRupees] = useState("");
  const [itemDesc, setItemDesc] = useState("");
  const [itemImageUrl, setItemImageUrl] = useState<string | null>(null);
  const [uploadStats, setUploadStats] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [editName, setEditName] = useState("");
  const [editCatId, setEditCatId] = useState("");
  const [editPriceRupees, setEditPriceRupees] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editImageUrl, setEditImageUrl] = useState<string | null>(null);
  const [editUploading, setEditUploading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const [cRes, iRes] = await Promise.all([
      fetch("/api/admin/menu/categories", { cache: "no-store" }),
      fetch("/api/admin/menu/items", { cache: "no-store" }),
    ]);
    const cJson = await cRes.json();
    const iJson = await iRes.json();
    const cats: Category[] = cJson.data?.categories ?? [];
    setCategories(cats);
    if ((!itemCatId || !cats.some((c) => c.id === itemCatId)) && cats.length > 0) {
      setItemCatId(cats[0].id);
    } else if (cats.length === 0) {
      setItemCatId("");
    }
    setItems((iJson.data?.items ?? []).filter((i: MenuItem) => !i.is_archived));
  }, [itemCatId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const processAndUploadImage = async (
    rawFile: File,
    onSuccess: (url: string, statsText: string) => void,
    setBusy: (b: boolean) => void
  ) => {
    setBusy(true);
    setFeedback(null);
    try {
      const optimized = await optimizeFoodImage(rawFile);
      const fd = new FormData();
      fd.append("file", optimized.file);
      const res = await fetch("/api/admin/menu/upload", { method: "POST", body: fd });
      const json = await res.json();
      URL.revokeObjectURL(optimized.previewUrl);
      if (!res.ok) {
        const msg = json.error?.message ?? "Upload failed";
        setFeedback(msg);
        showToast(msg, "error");
        return;
      }
      const statsText = `${optimized.width}×${optimized.height} WebP • ${formatBytes(
        optimized.originalBytes
      )} → ${formatBytes(optimized.optimizedBytes)}`;
      onSuccess(json.data.url, statsText);
      showToast("Image optimized and uploaded", "success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Image processing failed";
      setFeedback(msg);
      showToast(msg, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const res = await fetch("/api/admin/menu/categories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: catName,
        sort_order: Number(catSort) || 0,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setFeedback(json.error?.message ?? "Failed to add category");
      return;
    }
    setCatName("");
    setCatSort("0");
    showToast("Category added", "success");
    await loadData();
  };

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const pricePaise = rupeesToPaise(Number(itemPriceRupees));
    const res = await fetch("/api/admin/menu/items", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        category_id: itemCatId,
        name: itemName,
        description: itemDesc,
        price_paise: pricePaise,
        image_url: itemImageUrl,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setFeedback(json.error?.message ?? "Failed to add item");
      return;
    }
    setItemName("");
    setItemPriceRupees("");
    setItemDesc("");
    setItemImageUrl(null);
    setUploadStats(null);
    showToast("Menu item created", "success");
    await loadData();
  };

  const openEditModal = (item: MenuItem) => {
    setEditingItem(item);
    setEditName(item.name);
    setEditCatId(item.category_id);
    setEditPriceRupees((item.price_paise / 100).toString());
    setEditDesc(item.description);
    setEditImageUrl(item.image_url);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;
    setFeedback(null);
    const res = await fetch("/api/admin/menu/items", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: editingItem.id,
        name: editName,
        category_id: editCatId,
        price_paise: rupeesToPaise(Number(editPriceRupees)),
        description: editDesc,
        image_url: editImageUrl,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setFeedback(json.error?.message ?? "Failed to update item");
      return;
    }
    setEditingItem(null);
    showToast("Menu item updated", "success");
    await loadData();
  };

  const toggleAvailability = async (item: MenuItem) => {
    await fetch("/api/admin/menu/items", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: item.id, is_available: !item.is_available }),
    });
    await loadData();
  };

  const deleteCategory = async (cat: Category) => {
    if (!window.confirm(`Delete category "${cat.name}"?`)) return;
    setFeedback(null);
    const res = await fetch(`/api/admin/menu/categories?id=${cat.id}`, {
      method: "DELETE",
    });
    const json = await res.json();
    if (!res.ok) {
      setFeedback(json.error?.message ?? "Failed to delete category");
      return;
    }
    if (itemCatId === cat.id) setItemCatId("");
    showToast("Category deleted", "success");
    await loadData();
  };

  const deleteItem = async (item: MenuItem) => {
    if (
      !window.confirm(
        `Delete "${item.name}"? It will be removed from the menu while keeping historical orders intact.`
      )
    ) {
      return;
    }
    setFeedback(null);
    const res = await fetch(`/api/admin/menu/items?id=${item.id}`, {
      method: "DELETE",
    });
    const json = await res.json();
    if (!res.ok) {
      setFeedback(json.error?.message ?? "Failed to delete menu item");
      return;
    }
    showToast("Menu item deleted", "success");
    await loadData();
  };

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold text-stone-900">Menu Management</h1>

      {feedback && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-900">
          {feedback}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Add Category */}
        <form
          onSubmit={handleAddCategory}
          className="space-y-3 rounded-2xl border border-[#e7e0d6] bg-white p-5 shadow-sm"
        >
          <h2 className="text-sm font-bold text-stone-900">Add Category</h2>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              required
              placeholder="Category name (e.g. Hot Coffee)"
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              className="min-h-[42px] flex-1 rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm focus:border-[#4a2c1d] focus:outline-none"
            />
            <div className="flex gap-2">
              <input
                type="number"
                min={0}
                value={catSort}
                onChange={(e) => setCatSort(e.target.value)}
                placeholder="Order"
                className="min-h-[42px] w-20 rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="flex min-h-[42px] flex-1 items-center justify-center gap-1 rounded-xl bg-[#4a2c1d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#382014] sm:flex-none"
              >
                <Plus className="h-4 w-4" /> Add
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            {categories.map((c) => (
              <span
                key={c.id}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#e7e0d6] bg-[#faf7f2] px-3 py-1 text-xs font-medium text-stone-700"
              >
                <span>
                  {c.name} (#{c.sort_order})
                </span>
                <button
                  type="button"
                  aria-label={`Delete category ${c.name}`}
                  onClick={() => deleteCategory(c)}
                  className="rounded-full p-0.5 text-stone-400 hover:bg-rose-100 hover:text-rose-700"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </span>
            ))}
          </div>
        </form>

        {/* Add Food Item */}
        <form
          onSubmit={handleAddItem}
          className="space-y-3 rounded-2xl border border-[#e7e0d6] bg-white p-5 shadow-sm"
        >
          <h2 className="text-sm font-bold text-stone-900">Add Food Item</h2>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <input
              type="text"
              required
              placeholder="Item name"
              value={itemName}
              onChange={(e) => setItemName(e.target.value)}
              className="min-h-[42px] rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm focus:border-[#4a2c1d] focus:outline-none"
            />
            <select
              required
              value={itemCatId}
              onChange={(e) => setItemCatId(e.target.value)}
              className="min-h-[42px] rounded-xl border border-[#e7e0d6] bg-white px-3 py-2 text-sm focus:border-[#4a2c1d] focus:outline-none"
            >
              <option value="" disabled>
                Select category
              </option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <input
              type="number"
              required
              step="0.01"
              min="0"
              placeholder="Price (INR, e.g. 140)"
              value={itemPriceRupees}
              onChange={(e) => setItemPriceRupees(e.target.value)}
              className="min-h-[42px] rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm focus:border-[#4a2c1d] focus:outline-none"
            />
            <label className="flex min-h-[42px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[#c9bfb2] bg-[#faf7f2] px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-[#f4efe6]">
              <Upload className="h-4 w-4" />
              <span>
                {uploading
                  ? "Optimizing..."
                  : itemImageUrl
                    ? "Replace Image"
                    : "Upload Photo (Auto-WebP)"}
              </span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    void processAndUploadImage(
                      f,
                      (url, stats) => {
                        setItemImageUrl(url);
                        setUploadStats(stats);
                      },
                      setUploading
                    );
                  }
                }}
                className="hidden"
              />
            </label>
          </div>

          {itemImageUrl && (
            <div className="flex items-center gap-3 rounded-xl border border-[#e7e0d6] bg-[#faf7f2] p-2.5">
              <FoodImage
                src={itemImageUrl}
                alt="Uploaded preview"
                aspect="4/3"
                className="h-14 w-20 shrink-0 rounded-lg"
              />
              <div className="min-w-0 flex-1 text-xs">
                <p className="font-semibold text-emerald-700">Ready to save</p>
                {uploadStats && <p className="truncate text-stone-500">{uploadStats}</p>}
              </div>
              <button
                type="button"
                onClick={() => {
                  setItemImageUrl(null);
                  setUploadStats(null);
                }}
                className="text-xs font-semibold text-rose-700 underline"
              >
                Remove
              </button>
            </div>
          )}

          <textarea
            rows={2}
            placeholder="Description"
            value={itemDesc}
            onChange={(e) => setItemDesc(e.target.value)}
            className="w-full rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm focus:border-[#4a2c1d] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!itemCatId || uploading}
            className="min-h-[42px] rounded-xl bg-[#4a2c1d] px-5 py-2 text-xs font-semibold text-white hover:bg-[#382014] disabled:bg-stone-300"
          >
            Create Menu Item
          </button>
        </form>
      </div>

      {/* Mobile Menu Cards */}
      <div className="space-y-3 md:hidden">
        {items.map((item) => {
          const cat = categories.find((c) => c.id === item.category_id);
          return (
            <div
              key={item.id}
              className="rounded-2xl border border-[#e7e0d6] bg-white p-4 shadow-sm"
            >
              <div className="flex items-start gap-3">
                <FoodImage
                  src={item.image_url}
                  alt={item.name}
                  aspect="4/3"
                  className="h-16 w-20 shrink-0 rounded-xl"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-stone-900">{item.name}</p>
                  <p className="text-xs text-stone-500">{cat?.name ?? "-"}</p>
                  <p className="mt-1 text-sm font-bold text-[#4a2c1d]">
                    {formatPaise(item.price_paise)}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#f4efe6] pt-3">
                <button
                  onClick={() => toggleAvailability(item)}
                  className={`min-h-[36px] rounded-full px-3 py-1 text-xs font-semibold ${
                    item.is_available
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-rose-100 text-rose-800"
                  }`}
                >
                  {item.is_available ? "Available" : "Unavailable"}
                </button>
                <button
                  onClick={() => openEditModal(item)}
                  className="ml-auto inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[#e7e0d6] px-3 py-1.5 text-xs font-semibold text-stone-700"
                >
                  <Pencil className="h-3.5 w-3.5" /> Edit
                </button>
                <button
                  onClick={() => deleteItem(item)}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Desktop Table */}
      <div className="hidden overflow-hidden rounded-2xl border border-[#e7e0d6] bg-white shadow-sm md:block">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[#e7e0d6] bg-[#faf7f2] text-xs uppercase text-stone-500">
            <tr>
              <th className="px-4 py-3">Item</th>
              <th className="px-4 py-3">Category</th>
              <th className="px-4 py-3">Price</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#f4efe6]">
            {items.map((item) => {
              const cat = categories.find((c) => c.id === item.category_id);
              return (
                <tr key={item.id} className="hover:bg-[#faf7f2]/50">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <FoodImage
                        src={item.image_url}
                        alt={item.name}
                        aspect="4/3"
                        className="h-11 w-14 shrink-0 rounded-lg"
                      />
                      <span className="font-semibold text-stone-900">{item.name}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-stone-600">{cat?.name ?? "-"}</td>
                  <td className="px-4 py-3 font-bold text-[#4a2c1d]">
                    {formatPaise(item.price_paise)}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => toggleAvailability(item)}
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        item.is_available
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-rose-100 text-rose-800"
                      }`}
                    >
                      {item.is_available ? "Available" : "Unavailable"}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        onClick={() => openEditModal(item)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#e7e0d6] px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-[#f4efe6]"
                      >
                        <Pencil className="h-3.5 w-3.5" /> Edit
                      </button>
                      <button
                        onClick={() => deleteItem(item)}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Edit Item Modal */}
      {editingItem && (
        <div
          className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
          onClick={() => setEditingItem(null)}
        >
          <form
            onSubmit={handleSaveEdit}
            onClick={(e) => e.stopPropagation()}
            className="animate-fade-up w-full max-w-md space-y-3 rounded-t-3xl bg-white p-5 shadow-xl sm:rounded-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-stone-900">Edit Menu Item</h2>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="rounded-lg p-1 text-stone-500 hover:bg-[#f4efe6]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <input
              type="text"
              required
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              placeholder="Item name"
              className="min-h-[42px] w-full rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm"
            />

            <div className="grid grid-cols-2 gap-2.5">
              <select
                required
                value={editCatId}
                onChange={(e) => setEditCatId(e.target.value)}
                className="min-h-[42px] rounded-xl border border-[#e7e0d6] bg-white px-3 py-2 text-sm"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                type="number"
                required
                step="0.01"
                min="0"
                value={editPriceRupees}
                onChange={(e) => setEditPriceRupees(e.target.value)}
                placeholder="Price (INR)"
                className="min-h-[42px] rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm"
              />
            </div>

            <div className="flex items-center gap-3 rounded-xl border border-[#e7e0d6] bg-[#faf7f2] p-2.5">
              <FoodImage
                src={editImageUrl}
                alt={editName}
                aspect="4/3"
                className="h-14 w-20 shrink-0 rounded-lg"
              />
              <label className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#c9bfb2] bg-white px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-[#f4efe6]">
                <Upload className="h-3.5 w-3.5" />
                <span>{editUploading ? "Optimizing..." : "Replace Photo"}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      void processAndUploadImage(
                        f,
                        (url) => setEditImageUrl(url),
                        setEditUploading
                      );
                    }
                  }}
                  className="hidden"
                />
              </label>
            </div>

            <textarea
              rows={2}
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              placeholder="Description"
              className="w-full rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm"
            />

            <button
              type="submit"
              disabled={editUploading}
              className="min-h-[44px] w-full rounded-xl bg-[#4a2c1d] py-2.5 text-sm font-semibold text-white hover:bg-[#382014] disabled:bg-stone-300"
            >
              Save Changes
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
