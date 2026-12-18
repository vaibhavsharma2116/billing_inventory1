import { supabase } from "@/integrations/supabase/client";

export type DistributorCsaLink = {
  distributor_id: string;
  csa_id: string;
  is_primary: boolean;
};

/**
 * Safely fetch all multi-CSA mappings from `distributor_csas`, falling back to
 * `distributors.csa_id` if the migration has not been applied yet.
 */
export async function fetchDistributorCsaLinks(): Promise<{
  links: DistributorCsaLink[];
  tableReady: boolean;
}> {
  const { data, error } = await (supabase as any)
    .from("distributor_csas")
    .select("distributor_id, csa_id, is_primary");

  if (error) {
    return { links: [], tableReady: false };
  }

  return {
    links: (data ?? []) as DistributorCsaLink[],
    tableReady: true,
  };
}

/**
 * Build a Map<distributorId, csaIds[]> where primary CSA is placed first,
 * combining `distributors.csa_id` and `distributor_csas` rows without duplicates.
 */
export function buildDistributorCsaMap(
  distributors: { id: string; csa_id?: string | null }[],
  links: DistributorCsaLink[],
): Map<string, string[]> {
  const map = new Map<string, string[]>();

  for (const d of distributors) {
    if (d.csa_id) map.set(d.id, [d.csa_id]);
  }

  const ordered = [...links].sort((a, b) => Number(b.is_primary) - Number(a.is_primary));
  for (const l of ordered) {
    const cur = map.get(l.distributor_id) ?? [];
    if (!cur.includes(l.csa_id)) {
      cur.push(l.csa_id);
      map.set(l.distributor_id, cur);
    }
  }

  return map;
}

/** Check whether a distributor is mapped to a specific CSA (primary or secondary). */
export function isDistributorMappedToCsa(
  dist: { id: string; csa_id?: string | null },
  csaId: string,
  links: DistributorCsaLink[],
): boolean {
  if (dist.csa_id === csaId) return true;
  return links.some((l) => l.distributor_id === dist.id && l.csa_id === csaId);
}

/**
 * Compute accurate net outstanding for one distributor against one CSA:
 * Uses actual CSA primary invoices/orders minus approved `csa_payments` for that pair
 * whenever CSA-level transactions exist, so multi-CSA distributors never double-count debt.
 */
export function computeCsaDistributorBalance({
  distributorId,
  csaId,
  primaryCsaId,
  distributorOutstanding,
  billedByDist,
  paidByDist,
}: {
  distributorId: string;
  csaId: string | null;
  primaryCsaId: string | null;
  distributorOutstanding: number;
  billedByDist: Map<string, number>;
  paidByDist: Map<string, number>;
}): number {
  const billed = billedByDist.get(distributorId) ?? 0;
  const paid = paidByDist.get(distributorId) ?? 0;
  if (billed > 0 || paid > 0) {
    return Math.max(0, billed - paid);
  }
  if (!csaId || primaryCsaId === csaId) {
    return Math.max(0, distributorOutstanding);
  }
  return 0;
}
