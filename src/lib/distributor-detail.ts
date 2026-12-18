import { supabase } from "@/integrations/supabase/client";
import { buildDistributorCsaMap, fetchDistributorCsaLinks } from "@/lib/distributor-csa";

/** Fetch full drill-down profile, network, stock, orders, deliveries, payments, and claims for one distributor. */
export async function fetchDistributorDetail(distributorId: string) {
  const [distRes, retailersRes, stockRes, ordersRes, deliveriesRes, csaPaymentsRes, claimsRes, csasRes, linkRes] =
    await Promise.all([
      supabase.from("distributors").select("*, csas(name, city)").eq("id", distributorId).maybeSingle(),
      supabase
        .from("retailers")
        .select("id, name, city, area, pincode, phone, retailer_type, outstanding")
        .eq("distributor_id", distributorId)
        .order("name"),
      supabase
        .from("distributor_stock")
        .select("id, physical_qty, reserved_qty, batch_no, products(name, sku, ptr)")
        .eq("distributor_id", distributorId),
      supabase
        .from("orders")
        .select("id, order_no, kind, status, total_amount, created_at, salesman_id, retailers(name), csas(name)")
        .eq("distributor_id", distributorId)
        .order("created_at", { ascending: false }),
      supabase
        .from("deliveries")
        .select("id, transporter_name, lr_no, transporter_mobile, vehicle_no, dispatch_date, status, csas(name)")
        .eq("distributor_id", distributorId)
        .order("created_at", { ascending: false }),
      supabase
        .from("csa_payments")
        .select("id, amount, mode, reference, status, created_at, csas(name)")
        .eq("distributor_id", distributorId)
        .order("created_at", { ascending: false }),
      supabase
        .from("claims")
        .select("id, claim_amount, extra_margin, display_amount, approved_amount, invoice_no, status, created_at, retailers(name)")
        .eq("distributor_id", distributorId)
        .order("created_at", { ascending: false }),
      supabase.from("csas").select("id, name, city").order("name"),
      fetchDistributorCsaLinks(),
    ]);

  const mappedCsaIds = distRes.data
    ? (buildDistributorCsaMap([distRes.data], linkRes.links).get(distRes.data.id) ??
        (distRes.data.csa_id ? [distRes.data.csa_id] : []))
    : [];
  const csaById = new Map((csasRes.data ?? []).map((c) => [c.id, c]));
  const mappedCsas = mappedCsaIds
    .map((cid) => csaById.get(cid))
    .filter((c): c is { id: string; name: string; city: string | null } => Boolean(c));

  const retailers = retailersRes.data ?? [];
  const retailerIds = retailers.map((r) => r.id);

  // Fetch collections either directly linked to distributor_id or from mapped retailers
  const collectionsQuery = (supabase.from("collections") as any)
    .select("id, amount, mode, reference, status, created_at, retailer_id, salesman_id, retailers(name)")
    .order("created_at", { ascending: false });

  const collectionsRes =
    retailerIds.length > 0
      ? await collectionsQuery.or(`distributor_id.eq.${distributorId},retailer_id.in.(${retailerIds.join(",")})`)
      : await collectionsQuery.eq("distributor_id", distributorId);

  const orders = ordersRes.data ?? [];
  const collections = (collectionsRes.data ?? []) as Array<{
    id: string;
    amount: number;
    mode: string;
    reference: string | null;
    status: string;
    created_at: string;
    retailer_id: string | null;
    salesman_id: string;
    retailers: { name: string } | null;
  }>;

  const userIds = Array.from(
    new Set([
      ...orders.map((o) => o.salesman_id).filter((x): x is string => Boolean(x)),
      ...collections.map((c) => c.salesman_id).filter((x): x is string => Boolean(x)),
    ]),
  );

  const profilesRes =
    userIds.length > 0
      ? await supabase.from("profiles").select("id, full_name").in("id", userIds)
      : { data: [] as { id: string; full_name: string }[] };

  const profileNames = new Map((profilesRes.data ?? []).map((p) => [p.id, p.full_name]));

  return {
    distributor: distRes.data,
    mappedCsas,
    retailers,
    stock: stockRes.data ?? [],
    orders,
    deliveries: deliveriesRes.data ?? [],
    collections,
    csaPayments: csaPaymentsRes.data ?? [],
    claims: claimsRes.data ?? [],
    profileNames,
  };
}

export type DistributorDetail = Awaited<ReturnType<typeof fetchDistributorDetail>>;

