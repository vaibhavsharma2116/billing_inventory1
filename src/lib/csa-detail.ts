import { supabase } from "@/integrations/supabase/client";
import { computeCsaDistributorBalance, fetchDistributorCsaLinks, isDistributorMappedToCsa } from "@/lib/distributor-csa";

export async function fetchCsaDetail(csaId: string) {
  const [csaRes, distributors, stock, orders, deliveries, payments, linkRes] = await Promise.all([
    supabase.from("csas").select("*, depots(name, city)").eq("id", csaId).maybeSingle(),
    supabase.from("distributors").select("id, name, city, state, phone, email, outstanding, csa_id").order("name"),
    supabase
      .from("csa_stock")
      .select("id, physical_qty, reserved_qty, products(name, sku, ptr)")
      .eq("csa_id", csaId),
    supabase
      .from("orders")
      .select("id, order_no, kind, status, total_amount, created_at, distributor_id, distributors(name)")
      .eq("csa_id", csaId)
      .order("created_at", { ascending: false }),
    supabase
      .from("deliveries")
      .select("id, transporter_name, lr_no, transporter_mobile, vehicle_no, dispatch_date, status, distributors(name)")
      .eq("csa_id", csaId)
      .order("created_at", { ascending: false }),
    supabase
      .from("csa_payments")
      .select("id, distributor_id, amount, mode, reference, status, created_at, distributors(name)")
      .eq("csa_id", csaId)
      .order("created_at", { ascending: false }),
    fetchDistributorCsaLinks(),
  ]);

  const orderRows = orders.data ?? [];
  const paymentRows = payments.data ?? [];

  const billedByDist = new Map<string, number>();
  for (const o of orderRows) {
    if (o.kind !== "primary" || o.status === "rejected" || !o.distributor_id) continue;
    billedByDist.set(o.distributor_id, (billedByDist.get(o.distributor_id) ?? 0) + Number(o.total_amount ?? 0));
  }
  const paidByDist = new Map<string, number>();
  for (const p of paymentRows) {
    if (p.status !== "approved" || !p.distributor_id) continue;
    paidByDist.set(p.distributor_id, (paidByDist.get(p.distributor_id) ?? 0) + Number(p.amount ?? 0));
  }

  const mappedDistributors = (distributors.data ?? [])
    .filter((d) => isDistributorMappedToCsa(d, csaId, linkRes.links))
    .map((d) => ({
      ...d,
      isPrimary: d.csa_id === csaId,
      csaBalance: computeCsaDistributorBalance({
        distributorId: d.id,
        csaId,
        primaryCsaId: d.csa_id,
        distributorOutstanding: Number(d.outstanding ?? 0),
        billedByDist,
        paidByDist,
      }),
    }));

  return {
    csa: csaRes.data,
    distributors: mappedDistributors,
    stock: stock.data ?? [],
    orders: orderRows,
    deliveries: deliveries.data ?? [],
    payments: paymentRows,
  };
}

export type CsaDetail = Awaited<ReturnType<typeof fetchCsaDetail>>;
