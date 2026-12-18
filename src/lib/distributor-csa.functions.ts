import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const saveSchema = z.object({
  distributorId: z.string().uuid(),
  csaIds: z.array(z.string().uuid()),
  primaryCsaId: z.string().uuid().optional().nullable(),
});

async function assertSuperAdmin(supabase: any, userId: string) {
  const { data, error } = await supabase.rpc("has_role", {
    _user_id: userId,
    _role: "super_admin",
  });
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Only company admin can update distributor CSA mappings");
}

export const saveDistributorCsas = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => saveSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertSuperAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const uniqueIds = Array.from(new Set(data.csaIds));
    const resolvedPrimary =
      data.primaryCsaId && uniqueIds.includes(data.primaryCsaId)
        ? data.primaryCsaId
        : (uniqueIds[0] ?? null);

    // 1. Always keep distributors.csa_id synced with Primary CSA
    const { error: distErr } = await supabaseAdmin
      .from("distributors")
      .update({ csa_id: resolvedPrimary })
      .eq("id", data.distributorId);
    if (distErr) throw new Error(distErr.message);

    // 2. Sync join table distributor_csas if migration is live
    const { error: delErr } = await (supabaseAdmin as any)
      .from("distributor_csas")
      .delete()
      .eq("distributor_id", data.distributorId);

    if (delErr) {
      if (uniqueIds.length <= 1) {
        return { primaryCsaId: resolvedPrimary, multiTableSynced: false };
      }
      throw new Error(
        `Primary CSA saved, lekin multi-CSA table (distributor_csas) abhi database me active nahi hai: ${delErr.message}`,
      );
    }

    if (uniqueIds.length > 0) {
      const rows = uniqueIds.map((cid) => ({
        distributor_id: data.distributorId,
        csa_id: cid,
        is_primary: cid === resolvedPrimary,
      }));
      const { error: insErr } = await (supabaseAdmin as any)
        .from("distributor_csas")
        .insert(rows);
      if (insErr) throw new Error(insErr.message);
    }

    return { primaryCsaId: resolvedPrimary, multiTableSynced: true };
  });
