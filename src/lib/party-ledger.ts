import { supabase } from "@/integrations/supabase/client";
import { fetchDistributorCsaLinks, isDistributorMappedToCsa } from "@/lib/distributor-csa";

export type PartyType = "retailer" | "distributor" | "csa";

export type LedgerBill = {
  id: string;
  invoiceNo: string;
  orderNo: string;
  date: string;
  amount: number;
  paid: number;
  balance: number;
};

export type LedgerPayment = {
  id: string;
  date: string;
  amount: number;
  mode: string;
  reference: string;
  appliedTo: string;
  unapplied: number;
};

export type PartyLedger = {
  party: { id: string; type: PartyType; name: string; area: string; creditLimit: number | null };
  bills: LedgerBill[];
  payments: LedgerPayment[];
  totals: { billed: number; received: number; balance: number; unapplied: number };
};

export type PartySummary = {
  id: string;
  type: PartyType;
  name: string;
  area: string;
  billed: number;
  received: number;
  balance: number;
};

const dstr = (v: unknown) => new Date(String(v)).toLocaleDateString("en-IN");

/** All parties (retailers + distributors) with billed / received / balance rollups.
 *  When csaId is provided, only distributors mapped to that CSA are returned.
 *  When depotId is provided, only CSAs of that depot and their distributors/retailers. */
export async function fetchParties(csaId?: string | null, depotId?: string | null): Promise<PartySummary[]> {
  let depotCsaIds: Set<string> | null = null;
  if (!csaId && depotId) {
    const { data: depotCsas } = await supabase.from("csas").select("id").eq("depot_id", depotId);
    depotCsaIds = new Set((depotCsas ?? []).map((c) => c.id));
    if (depotCsaIds.size === 0) return [];
  }

  const [retailers, distributors, csas, invoices, collections, csaPaymentsRes, linkRes] = await Promise.all([
    supabase.from("retailers").select("id, name, city, outstanding, distributor_id"),
    supabase.from("distributors").select("id, name, city, state, outstanding, csa_id"),
    (!csaId && depotId) ? supabase.from("csas").select("id, name, city, state, depot_id").eq("depot_id", depotId) : Promise.resolve({ data: [] }),
    supabase.from("invoices").select("net_amount, orders(retailer_id, distributor_id, csa_id)"),
    // @ts-ignore - The original code expects distributor_id and csa_id here even though schema lacks them
    supabase.from("collections").select("amount, retailer_id, distributor_id, csa_id").eq("status", "approved") as any,
    csaId
      ? supabase.from("csa_payments").select("amount, distributor_id, csa_id").eq("status", "approved").eq("csa_id", csaId)
      : Promise.resolve({ data: [] as { amount: number; distributor_id: string; csa_id: string }[] }),
    fetchDistributorCsaLinks(),
  ]);

  const allDistributors = distributors.data ?? [];
  const scopedDistributors = csaId
    ? allDistributors.filter((d) => isDistributorMappedToCsa(d, csaId, linkRes.links))
    : depotCsaIds
      ? allDistributors.filter((d) => {
          for (const cid of depotCsaIds!) {
            if (isDistributorMappedToCsa(d, cid, linkRes.links)) return true;
          }
          return false;
        })
      : allDistributors;

  const billed = new Map<string, number>();
  for (const i of invoices.data ?? []) {
    const o = i.orders as { retailer_id: string | null; distributor_id: string | null; csa_id: string | null } | null;
    // Retailer billing counts only against the retailer; distributor billed
    // counts only primary billing (orders with no retailer attached).
    if (o?.retailer_id) {
      billed.set(o.retailer_id, (billed.get(o.retailer_id) ?? 0) + Number(i.net_amount));
    } else if (o?.distributor_id) {
      if (csaId && o.csa_id !== csaId) continue;
      billed.set(o.distributor_id, (billed.get(o.distributor_id) ?? 0) + Number(i.net_amount));
    } else if (o?.csa_id) {
      billed.set(o.csa_id, (billed.get(o.csa_id) ?? 0) + Number(i.net_amount));
    }
  }
  const received = new Map<string, number>();
  if (csaId) {
    for (const p of csaPaymentsRes.data ?? []) {
      if (!p.distributor_id) continue;
      received.set(p.distributor_id, (received.get(p.distributor_id) ?? 0) + Number(p.amount));
    }
  } else {
    for (const c of collections.data ?? []) {
      const cAny = c as any;
      const id = cAny.retailer_id || cAny.distributor_id || cAny.csa_id;
      if (!id) continue;
      received.set(id, (received.get(id) ?? 0) + Number(c.amount));
    }
  }

  const rows: PartySummary[] = [];
  const scopedDistributorIds = depotId
    ? new Set(scopedDistributors.map((x) => x.id))
    : null;
  for (const r of retailers.data ?? []) {
    if (scopedDistributorIds && (!r.distributor_id || !scopedDistributorIds.has(r.distributor_id))) continue;
    const b = billed.get(r.id) ?? 0;
    const p = received.get(r.id) ?? 0;
    rows.push({
      id: r.id,
      type: "retailer",
      name: r.name,
      area: r.city ?? "—",
      billed: b,
      received: p,
      balance: b - p || Number(r.outstanding ?? 0),
    });
  }
  for (const d of scopedDistributors) {
    const b = billed.get(d.id) ?? 0;
    const p = received.get(d.id) ?? 0;
    const fallbackOut = !csaId || d.csa_id === csaId ? Number(d.outstanding ?? 0) : 0;
    rows.push({
      id: d.id,
      type: "distributor",
      name: d.name,
      area: [d.city, d.state].filter(Boolean).join(", ") || "—",
      billed: b,
      received: p,
      balance: b - p || fallbackOut,
    });
  }
  for (const c of csas.data ?? []) {
    const b = billed.get(c.id) ?? 0;
    const p = received.get(c.id) ?? 0;
    rows.push({
      id: c.id,
      type: "csa",
      name: c.name,
      area: [c.city, c.state].filter(Boolean).join(", ") || "—",
      billed: b,
      received: p,
      balance: b - p,
    });
  }
  return rows.sort((a, b) => b.balance - a.balance);
}

/** Bill-wise ledger with FIFO payment allocation for one party.
 *  When csaId is provided, distributor ledgers are restricted to that CSA mapping. */
export async function fetchPartyLedger(
  type: PartyType,
  id: string,
  csaId?: string | null,
  depotId?: string | null,
): Promise<PartyLedger> {
  const [partyRes, linkRes] = await Promise.all([
    type === "retailer"
      ? supabase.from("retailers").select("id, name, city, credit_limit, distributor_id").eq("id", id).maybeSingle()
      : type === "distributor"
      ? supabase.from("distributors").select("id, name, city, state, csa_id").eq("id", id).maybeSingle()
      : supabase.from("csas").select("id, name, city, state, depot_id").eq("id", id).maybeSingle(),
    fetchDistributorCsaLinks(),
  ]);

  if (type === "distributor" && csaId) {
    const d = partyRes.data as { id: string; csa_id?: string | null } | null;
    if (!d || !isDistributorMappedToCsa(d, csaId, linkRes.links)) {
      throw new Error("This distributor is not mapped to your CSA.");
    }
  }

  if (depotId && !csaId) {
    const { data: depotCsas } = await supabase.from("csas").select("id").eq("depot_id", depotId);
    const csaIds = new Set((depotCsas ?? []).map((c) => c.id));
    if (type === "csa") {
      const c = partyRes.data as { depot_id?: string | null } | null;
      if (c?.depot_id !== depotId) {
        throw new Error("This CSA is not mapped to your depot.");
      }
    } else if (type === "distributor") {
      const d = partyRes.data as { id: string; csa_id?: string | null } | null;
      const mappedToDepot = !!d && Array.from(csaIds).some((cid) => isDistributorMappedToCsa(d, cid, linkRes.links));
      if (!mappedToDepot) {
        throw new Error("This distributor is not mapped to your depot.");
      }
    } else {
      const r = partyRes.data as { distributor_id?: string | null } | null;
      if (r?.distributor_id) {
        const { data: dist } = await supabase
          .from("distributors")
          .select("id, csa_id")
          .eq("id", r.distributor_id)
          .maybeSingle();
        const mappedToDepot =
          !!dist && Array.from(csaIds).some((cid) => isDistributorMappedToCsa(dist, cid, linkRes.links));
        if (!mappedToDepot) {
          throw new Error("This retailer is not mapped to your depot.");
        }
      }
    }
  }

  const invCol = type === "retailer" ? "orders.retailer_id" : type === "distributor" ? "orders.distributor_id" : "orders.csa_id";
  let invQuery = supabase
    .from("invoices")
    .select("id, invoice_no, net_amount, created_at, orders!inner(order_no, retailer_id, distributor_id, csa_id)")
    .eq(invCol, id)
    .order("created_at", { ascending: true });
  // Distributor ledger shows only its own primary billing, never retailer sales routed through it.
  if (type === "distributor") {
    invQuery = invQuery.is("orders.retailer_id", null);
    if (csaId) invQuery = invQuery.eq("orders.csa_id", csaId);
  }
  // CSA ledger shows only its own depot billing, never distributor sales routed through it.
  if (type === "csa") invQuery = invQuery.is("orders.retailer_id", null).is("orders.distributor_id", null);

  const colField = type === "retailer" ? "retailer_id" : type === "distributor" ? "distributor_id" : "csa_id";

  const [invoices, collections] = await Promise.all([
    invQuery,
    type === "distributor" && csaId
      ? supabase
          .from("csa_payments")
          .select("id, amount, mode, reference, created_at")
          .eq("distributor_id", id)
          .eq("csa_id", csaId)
          .eq("status", "approved")
          .order("created_at", { ascending: true })
      : supabase
          .from("collections")
          .select("id, amount, mode, reference, created_at")
          .eq(colField as any, id)
          .eq("status", "approved")
          .order("created_at", { ascending: true }),
  ]);

  const p = partyRes.data as
    | { id: string; name: string; city: string | null; state?: string | null; credit_limit?: number }
    | null;

  const bills: LedgerBill[] = (invoices.data ?? []).map((i) => ({
    id: i.id,
    invoiceNo: i.invoice_no,
    orderNo: (i.orders as { order_no: string } | null)?.order_no ?? "—",
    date: dstr(i.created_at),
    amount: Number(i.net_amount),
    paid: 0,
    balance: Number(i.net_amount),
  }));

  const payments: LedgerPayment[] = [];
  let cursor = 0;
  for (const c of collections.data ?? []) {
    let left = Number(c.amount);
    const applied: string[] = [];
    while (left > 0.01 && cursor < bills.length) {
      const bill = bills[cursor]!;
      const use = Math.min(left, bill.balance);
      if (use > 0) {
        bill.paid += use;
        bill.balance -= use;
        applied.push(bill.invoiceNo);
        left -= use;
      }
      if (bill.balance <= 0.01) cursor += 1;
      else break;
    }
    payments.push({
      id: c.id,
      date: dstr(c.created_at),
      amount: Number(c.amount),
      mode: c.mode,
      reference: c.reference ?? "—",
      appliedTo: applied.length ? applied.join(", ") : "On account",
      unapplied: left,
    });
  }

  const billedTotal = bills.reduce((s, b) => s + b.amount, 0);
  const receivedTotal = payments.reduce((s, x) => s + x.amount, 0);
  const unapplied = payments.reduce((s, x) => s + x.unapplied, 0);

  return {
    party: {
      id,
      type,
      name: p?.name ?? "Party",
      area: [p?.city, p?.state].filter(Boolean).join(", ") || "—",
      creditLimit: typeof p?.credit_limit === "number" ? p.credit_limit : null,
    },
    bills,
    payments,
    totals: {
      billed: billedTotal,
      received: receivedTotal,
      balance: bills.reduce((s, b) => s + b.balance, 0),
      unapplied,
    },
  };
}
