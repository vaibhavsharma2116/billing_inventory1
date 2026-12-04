import { supabase } from "@/integrations/supabase/client";

/** Fetch full drill-down profile, orders, payments, visits, claims, and BA counter summary for one retailer/outlet. */
export async function fetchRetailerDetail(retailerId: string) {
  const [retRes, ordersRes, collectionsRes, visitsRes, claimsRes, baProfilesRes, baStockRes, baSalesRes] =
    await Promise.all([
      supabase.from("retailers").select("*, distributors(name, city, state)").eq("id", retailerId).maybeSingle(),
      supabase
        .from("orders")
        .select("id, order_no, kind, status, total_amount, created_at, salesman_id, distributors(name)")
        .eq("retailer_id", retailerId)
        .order("created_at", { ascending: false }),
      supabase
        .from("collections")
        .select("id, amount, mode, reference, status, created_at, salesman_id")
        .eq("retailer_id", retailerId)
        .order("created_at", { ascending: false }),
      supabase
        .from("visits")
        .select("id, checked_in_at, productive, notes, salesman_id")
        .eq("retailer_id", retailerId)
        .order("checked_in_at", { ascending: false }),
      supabase
        .from("claims")
        .select("id, claim_amount, extra_margin, display_amount, approved_amount, invoice_no, status, created_at, distributors(name)")
        .eq("retailer_id", retailerId)
        .order("created_at", { ascending: false }),
      supabase.from("profiles").select("id, full_name, phone, designation").eq("retailer_id", retailerId),
      supabase.from("ba_stock").select("id, qty, ba_id, products(name, sku, mrp)").eq("retailer_id", retailerId),
      supabase
        .from("ba_sales")
        .select("id, qty, rate, amount, sale_date, ba_id, notes, products(name, sku)")
        .eq("retailer_id", retailerId)
        .order("sale_date", { ascending: false })
        .limit(200),
    ]);

  const orders = ordersRes.data ?? [];
  const collections = collectionsRes.data ?? [];
  const visits = visitsRes.data ?? [];
  const baStock = baStockRes.data ?? [];
  const baSales = baSalesRes.data ?? [];

  const userIds = Array.from(
    new Set([
      ...orders.map((o) => o.salesman_id).filter((x): x is string => Boolean(x)),
      ...collections.map((c) => c.salesman_id).filter((x): x is string => Boolean(x)),
      ...visits.map((v) => v.salesman_id).filter((x): x is string => Boolean(x)),
      ...baStock.map((s) => s.ba_id).filter((x): x is string => Boolean(x)),
      ...baSales.map((s) => s.ba_id).filter((x): x is string => Boolean(x)),
    ]),
  );

  const profilesRes =
    userIds.length > 0
      ? await supabase.from("profiles").select("id, full_name").in("id", userIds)
      : { data: [] as { id: string; full_name: string }[] };

  const profileNames = new Map((profilesRes.data ?? []).map((p) => [p.id, p.full_name]));

  return {
    retailer: retRes.data,
    orders,
    collections,
    visits,
    claims: claimsRes.data ?? [],
    baProfiles: baProfilesRes.data ?? [],
    baStock,
    baSales,
    profileNames,
  };
}

export type RetailerDetail = Awaited<ReturnType<typeof fetchRetailerDetail>>;

