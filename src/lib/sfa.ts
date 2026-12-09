export const inr = (n: number | null | undefined) => {
  const num = Number(n ?? 0);
  return "₹" + (Number.isInteger(num) ? num.toLocaleString("en-IN") : num.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
};

export const exactInr = inr;

export const compactInr = (n: number | null | undefined) => {
  const v = Number(n ?? 0);
  if (v >= 10000000) return "₹" + (v / 10000000).toFixed(2) + " Cr";
  if (v >= 100000) return "₹" + (v / 100000).toFixed(2) + " L";
  if (v >= 1000) return "₹" + (v / 1000).toFixed(1) + "K";
  return inr(v);
};

export const stockTone = (available: number) =>
  available === 0 ? "danger" : available <= 10 ? "warn" : "ok";

export const GST_RATE = 0.18;

export function gstBreakup(taxableValue: number) {
  const tax = taxableValue * GST_RATE;
  return {
    taxable: taxableValue,
    cgst: tax / 2,
    sgst: tax / 2,
    net: taxableValue + tax,
  };
}

export type SchemeRow = {
  id: string;
  title: string;
  product_id: string | null;
  min_qty: number | null;
  free_qty: number | null;
  min_value: number | null;
  discount_pct: number | null;
};

export function applyQtyScheme(schemes: SchemeRow[], productId: string, qty: number) {
  const s = schemes.find((x) => x.product_id === productId && x.min_qty && x.free_qty);
  if (!s || !s.min_qty || !s.free_qty || qty < s.min_qty) return { freeQty: 0, scheme: null as SchemeRow | null };
  return { freeQty: Math.floor(qty / s.min_qty) * s.free_qty, scheme: s };
}

export function valueScheme(schemes: SchemeRow[], orderValue: number) {
  const s = schemes.find((x) => x.min_value && x.discount_pct && orderValue >= x.min_value);
  if (!s) return { discount: 0, scheme: null as SchemeRow | null };
  return { discount: (orderValue * (s.discount_pct ?? 0)) / 100, scheme: s };
}

export type IncentiveSlab = { minPct: number; amount: number; hint: string; label: string };

export const INCENTIVE_SLABS: IncentiveSlab[] = [
  { minPct: 120, amount: 2000, hint: "120%+ slab", label: "120% and above — ₹2,000" },
  { minPct: 100, amount: 1000, hint: "100%+ slab", label: "100% to 119% — ₹1,000" },
  { minPct: 90, amount: 500, hint: "90%+ slab", label: "90% to 99% — ₹500" },
  { minPct: 0, amount: 0, hint: "Below 90%", label: "Below 90% — no incentive" },
];

export function incentiveFor(sales: number, target: number) {
  const achievement = target > 0 ? Math.round(((sales * 100) / target) * 1e6) / 1e6 : 0;
  const slab = INCENTIVE_SLABS.find((s) => achievement >= s.minPct) ?? INCENTIVE_SLABS[INCENTIVE_SLABS.length - 1]!;
  return { achievement, slab, amount: target > 0 ? slab.amount : 0 };
}

