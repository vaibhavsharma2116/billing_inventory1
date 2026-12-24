import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Upload } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Section } from "@/components/sfa/Shell";
import { inr, exactInr } from "@/lib/sfa";
import { extractShadeNumber, normalizeCategory } from "@/lib/sku-utils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type Form = {
  name: string;
  packing_size: string;
  hsn: string;
  gst_rate: string;
  sku: string;
  category: string;
  mrp: string;
  ptr: string;
  pts: string;
  csa_rate: string;
  opening_stock: string;
  barcode: string;
  shade_name: string;
  shade_number: string;
};

const empty: Form = {
  name: "",
  packing_size: "",
  hsn: "",
  gst_rate: "18",
  sku: "",
  category: "",
  mrp: "",
  ptr: "",
  pts: "",
  csa_rate: "",
  opening_stock: "",
  barcode: "",
  shade_name: "",
  shade_number: "",
};


type ProductRow = {
  id: string;
  name: string;
  sku: string;
  category: string | null;
  hsn: string | null;
  packing_size: string | null;
  mrp: number;
  ptr: number;
  pts: number;
  csa_rate: number;
  gst_rate: number;
  barcode?: string | null;
  shade_name?: string | null;
  shade_number?: string | null;
};

export function ProductManager() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(empty);
  const [search, setSearch] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);

  const { data: products = [], isLoading } = useQuery({
    queryKey: ["product-master"],
    queryFn: async () => {
      const extRes = await supabase
        .from("products")
        .select("id, name, sku, category, hsn, packing_size, mrp, ptr, pts, csa_rate, gst_rate, barcode, shade_name, shade_number")
        .order("name");
      if (!extRes.error) return (extRes.data ?? []) as unknown as ProductRow[];
      const baseRes = await supabase
        .from("products")
        .select("id, name, sku, category, hsn, packing_size, mrp, ptr, pts, csa_rate, gst_rate")
        .order("name");
      if (baseRes.error) throw baseRes.error;
      return (baseRes.data ?? []) as ProductRow[];
    },
  });

  const { data: stock = [] } = useQuery({
    queryKey: ["company-stock"],
    queryFn: async () => {
      const { data, error } = await supabase.from("company_stock").select("id, product_id, physical_qty");
      if (error) throw error;
      return data ?? [];
    },
  });

  const stockBy = useMemo(() => {
    const map: Record<string, { id: string; qty: number }> = {};
    stock.forEach((s) => (map[s.product_id] = { id: s.id, qty: s.physical_qty }));
    return map;
  }, [stock]);

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const startNew = () => {
    setEditId(null);
    setForm(empty);
    setOpen(true);
  };

  const startEdit = (p: ProductRow) => {
    setEditId(p.id);
    setForm({
      name: p.name,
      packing_size: p.packing_size ?? "",
      hsn: p.hsn ?? "",
      gst_rate: String(p.gst_rate ?? ""),
      sku: p.sku,
      category: p.category ?? "",
      mrp: String(p.mrp ?? ""),
      ptr: String(p.ptr ?? ""),
      pts: String(p.pts ?? ""),
      csa_rate: String(p.csa_rate ?? ""),
      opening_stock: String(stockBy[p.id]?.qty ?? ""),
      barcode: p.barcode ?? "",
      shade_name: p.shade_name ?? "",
      shade_number: p.shade_number ?? extractShadeNumber(p.name, p.sku),
    });
    setOpen(true);
  };


  const save = useMutation({
    mutationFn: async () => {
      if (!form.name.trim()) throw new Error("Product name is required");
      if (!form.sku.trim()) throw new Error("SKU code is required");
      const basePayload = {
        name: form.name.trim(),
        sku: form.sku.trim(),
        category: form.category.trim() ? normalizeCategory(form.category) : null,
        hsn: form.hsn.trim() || null,
        packing_size: form.packing_size.trim() || null,
        gst_rate: Number(form.gst_rate) || 0,
        mrp: Number(form.mrp) || 0,
        ptr: Number(form.ptr) || 0,
        pts: Number(form.pts) || 0,
        csa_rate: Number(form.csa_rate) || 0,
      };
      const extendedPayload = {
        ...basePayload,
        barcode: form.barcode.trim() || null,
        shade_name: form.shade_name.trim() || null,
        shade_number: form.shade_number.trim() || null,
      };
      let productId = editId;
      if (editId) {
        let { error } = await supabase.from("products").update(extendedPayload as never).eq("id", editId);
        if (error && /column|schema cache/i.test(error.message)) {
          ({ error } = await supabase.from("products").update(basePayload).eq("id", editId));
        }
        if (error) throw error;
      } else {
        let insRes = await supabase.from("products").insert(extendedPayload as never).select("id").single();
        if (insRes.error && /column|schema cache/i.test(insRes.error.message)) {
          insRes = await supabase.from("products").insert(basePayload).select("id").single();
        }
        if (insRes.error) throw insRes.error;
        productId = insRes.data.id;
      }

      const openRaw = form.opening_stock.trim();
      if (openRaw !== "" && productId) {
        const openQty = Number(openRaw);
        if (!Number.isFinite(openQty) || openQty < 0) throw new Error("Enter a valid opening stock quantity");
        const existing = stockBy[productId];
        if (existing) {
          const { error } = await supabase.from("company_stock").update({ physical_qty: openQty }).eq("id", existing.id);
          if (error) throw error;
        } else {
          const { error } = await supabase
            .from("company_stock")
            .insert({ product_id: productId, physical_qty: openQty, reserved_qty: 0 });
          if (error) throw error;
        }
      }
    },
    onSuccess: () => {
      toast.success(editId ? "Product updated across all channels" : "Product added to master");
      setOpen(false);
      setForm(empty);
      setEditId(null);
      qc.invalidateQueries({ queryKey: ["product-master"] });
      qc.invalidateQueries({ queryKey: ["company-stock"] });
      qc.invalidateQueries({ queryKey: ["company-live-stock"] });
      qc.invalidateQueries({ queryKey: ["booking-master"] });
    },


    onError: (e: Error) => toast.error(e.message),
  });

  const downloadSkuTemplate = async () => {
    try {
      const XLSX = await import("xlsx");
      const rows = products.map((p) => ({
        "SKU Code": p.sku,
        "Product Name": p.name,
        Category: normalizeCategory(p.category),
        "Shade Number": p.shade_number ?? extractShadeNumber(p.name, p.sku),
        "Shade Name": p.shade_name ?? "",
        "Bar Code": p.barcode ?? "",
        MRP: Number(p.mrp ?? 0),
        "Packing Size": p.packing_size ?? "",
      }));
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "SKU_Master");
      XLSX.writeFile(wb, "poppik-sku-master-template.xlsx");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const bulkUpload = useMutation({
    mutationFn: async (file: File) => {
      const XLSX = await import("xlsx");
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const firstSheet = wb.SheetNames[0];
      if (!firstSheet) throw new Error("Empty Excel file");
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[firstSheet]!);
      if (!rawRows.length) throw new Error("No rows found in sheet");

      const bySku = new Map(products.map((p) => [p.sku.trim().toLowerCase(), p]));
      let updated = 0;
      for (const r of rawRows) {
        const skuVal = String(r["SKU Code"] ?? r["Unique Code"] ?? r["sku"] ?? "").trim();
        if (!skuVal) continue;
        const match = bySku.get(skuVal.toLowerCase());
        if (!match) continue;
        const patch: Record<string, unknown> = {};
        const shadeNum = String(r["Shade Number"] ?? r["shade_number"] ?? "").trim();
        const shadeNm = String(r["Shade Name"] ?? r["shade_name"] ?? "").trim();
        const barCd = String(r["Bar Code"] ?? r["Barcode"] ?? r["barcode"] ?? "").trim();
        const catRaw = String(r["Category"] ?? r["category"] ?? "").trim();
        const mrpRaw = r["MRP"] ?? r["Product MRP"] ?? r["mrp"];
        if (shadeNum) patch["shade_number"] = shadeNum;
        if (shadeNm) patch["shade_name"] = shadeNm;
        if (barCd) patch["barcode"] = barCd;
        if (catRaw) patch["category"] = normalizeCategory(catRaw);
        if (mrpRaw !== undefined && mrpRaw !== "" && Number.isFinite(Number(mrpRaw))) {
          patch["mrp"] = Number(mrpRaw);
        }
        if (Object.keys(patch).length === 0) continue;
        const { error } = await supabase.from("products").update(patch as never).eq("id", match.id);
        if (error) throw error;
        updated += 1;
      }
      return updated;
    },
    onSuccess: (count) => {
      toast.success(`${count} SKUs updated cleanly`);
      qc.invalidateQueries({ queryKey: ["product-master"] });
      qc.invalidateQueries({ queryKey: ["sku-stock-intelligence"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const serialMap = useMemo(() => {
    const map = new Map<string, number>();
    products.forEach((p, i) => map.set(p.id, i + 1));
    return map;
  }, [products]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode ?? "").toLowerCase().includes(q) ||
        (p.shade_name ?? "").toLowerCase().includes(q) ||
        (p.shade_number ?? "").toLowerCase().includes(q) ||
        (p.category ?? "").toLowerCase().includes(q) ||
        (p.hsn ?? "").toLowerCase().includes(q),
    );
  }, [products, search]);

  return (
    <Section
      title="Product Master"
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="h-8 w-44"
            placeholder="Search SKU / Shade / Barcode"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Button size="sm" variant="outline" onClick={downloadSkuTemplate} disabled={products.length === 0}>
            <Download className="mr-1 size-3.5" /> SKU Excel
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) bulkUpload.mutate(f);
              e.target.value = "";
            }}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={bulkUpload.isPending}
            onClick={() => fileRef.current?.click()}
          >
            <Upload className="mr-1 size-3.5" /> {bulkUpload.isPending ? "Importing…" : "Import Shades"}
          </Button>
          <Button size="sm" onClick={startNew}>
            + Add Product
          </Button>
        </div>
      }
    >
      <div className="divide-y divide-border/60">
        {isLoading ? (
          <p className="p-4 text-sm text-muted-foreground">Loading products…</p>
        ) : filtered.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No products yet. Add your first SKU.</p>
        ) : (
          filtered.map((p, idx) => (
            <button
              key={p.id}
              onClick={() => startEdit(p)}
              className="flex w-full items-center justify-between gap-3 p-3 text-left text-sm hover:bg-muted/40"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-7 min-w-[28px] shrink-0 items-center justify-center rounded-md bg-muted px-1.5 text-xs font-semibold tabular-nums text-muted-foreground">
                  {serialMap.get(p.id) ?? idx + 1}
                </span>
                <div className="min-w-0">
                  <p className="truncate font-medium">
                    {p.name}
                    {p.packing_size ? <span className="text-muted-foreground"> • {p.packing_size}</span> : null}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {p.sku}
                    {p.category ? ` • ${normalizeCategory(p.category)}` : ""}
                    {p.shade_name || p.shade_number ? ` • Shade ${[p.shade_number, p.shade_name].filter(Boolean).join(" ")}` : ""}
                    {p.barcode ? ` • Barcode ${p.barcode}` : ""}
                    {` • HSN ${p.hsn ?? "—"} • GST ${p.gst_rate}% • Company stock ${stockBy[p.id]?.qty ?? 0}`}
                  </p>
                </div>
              </div>
              <div className="shrink-0 text-right text-[11px] text-muted-foreground">
                <p className="text-sm font-semibold tabular-nums text-foreground">MRP {inr(p.mrp)}</p>
                <p className="tabular-nums">
                  Retail {exactInr(p.ptr)} • Dist {exactInr(p.pts)} • CSA {exactInr(p.csa_rate)}
                </p>
              </div>
            </button>
          ))
        )}
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editId ? `Edit Product #${serialMap.get(editId) ?? ""}` : "New Product"}</DialogTitle>
            <DialogDescription>
              Saved products appear in every channel — CSA, distributor, salesman and BA.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="p-name">Product name *</Label>
              <Input id="p-name" value={form.name} onChange={set("name")} placeholder="Matte Lipstick" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="p-pack">Packing size</Label>
                <Input id="p-pack" value={form.packing_size} onChange={set("packing_size")} placeholder="12 pcs / box" />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="p-sku">SKU code *</Label>
                <Input id="p-sku" value={form.sku} onChange={set("sku")} placeholder="PPK-LIP-001" />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="p-hsn">HSN code</Label>
                <Input id="p-hsn" value={form.hsn} onChange={set("hsn")} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="p-gst">GST %</Label>
                <Input id="p-gst" inputMode="decimal" value={form.gst_rate} onChange={set("gst_rate")} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="p-cat">Category</Label>
                <Input id="p-cat" value={form.category} onChange={set("category")} placeholder="LIPS / FACE / NAILS / SKINCARE" />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="p-shade-no">Shade number</Label>
                <Input id="p-shade-no" value={form.shade_number} onChange={set("shade_number")} placeholder="05 / 10" />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="p-shade-name">Shade name</Label>
                <Input id="p-shade-name" value={form.shade_name} onChange={set("shade_name")} placeholder="Garnet Love" />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="p-barcode">Bar code (EAN)</Label>
                <Input id="p-barcode" value={form.barcode} onChange={set("barcode")} placeholder="890614..." />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="p-mrp">MRP</Label>
                <Input id="p-mrp" inputMode="decimal" value={form.mrp} onChange={set("mrp")} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="p-ptr">Retail rate</Label>
                <Input id="p-ptr" inputMode="decimal" value={form.ptr} onChange={set("ptr")} />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="p-pts">Distributor rate</Label>
                <Input id="p-pts" inputMode="decimal" value={form.pts} onChange={set("pts")} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="p-csa">CSA rate</Label>
                <Input id="p-csa" inputMode="decimal" value={form.csa_rate} onChange={set("csa_rate")} />
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="p-open">Company opening stock (qty)</Label>
              <Input id="p-open" inputMode="numeric" value={form.opening_stock} onChange={set("opening_stock")} placeholder="0" />
              <p className="text-[11px] text-muted-foreground">
                This is head-office stock. Master depots see it live and can punch purchase orders against it.
              </p>
            </div>

            <p className="text-[11px] text-muted-foreground">
              CSA and distributor rates are fixed here. Each retailer's own margin and display amount are set on the
              retailer, and the retail bill is calculated automatically from this retail rate.
            </p>
          </div>
          <DialogFooter>
            <Button onClick={() => save.mutate()} disabled={save.isPending}>
              {save.isPending ? "Saving…" : editId ? "Update product" : "Save product"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  );
}
