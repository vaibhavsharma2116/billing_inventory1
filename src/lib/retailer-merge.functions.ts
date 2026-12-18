import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const pairSchema = z
  .object({
    sourceId: z.string().uuid(),
    targetId: z.string().uuid(),
  })
  .refine((d) => d.sourceId !== d.targetId, {
    message: "Source aur Target outlet alag-alag hone chahiye",
  });

const mergeSchema = z
  .object({
    sourceId: z.string().uuid(),
    targetId: z.string().uuid(),
    fillMissingFields: z.boolean().optional().default(true),
  })
  .refine((d) => d.sourceId !== d.targetId, {
    message: "Duplicate aur Primary outlet alag-alag hone chahiye",
  });

const REF_TABLES = [
  "profiles",
  "visits",
  "ba_stock",
  "ba_sales",
  "ba_stock_moves",
  "orders",
  "collections",
  "claims",
] as const;

type RefTable = (typeof REF_TABLES)[number];

export type RetailerPreviewSide = {
  id: string;
  name: string;
  ownerName: string | null;
  phone: string | null;
  address: string | null;
  shippingAddress: string | null;
  city: string | null;
  area: string | null;
  state: string | null;
  pincode: string | null;
  gstin: string | null;
  email: string | null;
  retailerType: string;
  distributorId: string | null;
  distributorName: string | null;
  outstanding: number;
  baNames: string[];
  counts: Record<RefTable, number>;
};

export type RetailerMergePreview = {
  source: RetailerPreviewSide;
  target: RetailerPreviewSide;
  warnings: string[];
};

export type RetailerMergeResult = {
  sourceId: string;
  targetId: string;
  sourceName: string;
  targetName: string;
  moved: Record<RefTable, number>;
  updatedFields: string[];
  totalMoved: number;
};

async function assertSuperAdmin(supabase: any, userId: string) {
  const { data, error } = await supabase.rpc("has_role", {
    _user_id: userId,
    _role: "super_admin",
  });
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Only company admin can merge retail outlets");
}

async function getCountsForRetailer(
  supabaseAdmin: any,
  retailerId: string
): Promise<Record<RefTable, number>> {
  const entries = await Promise.all(
    REF_TABLES.map(async (table) => {
      const { count, error } = await (supabaseAdmin.from(table) as any)
        .select("id", { count: "exact", head: true })
        .eq("retailer_id", retailerId);
      if (error) throw new Error(`${table} count failed: ${error.message}`);
      return [table, count ?? 0] as const;
    })
  );
  return Object.fromEntries(entries) as Record<RefTable, number>;
}

async function buildSide(
  supabaseAdmin: any,
  retailerId: string
): Promise<RetailerPreviewSide> {
  const [{ data: r, error: rErr }, counts, { data: profs, error: pErr }] =
    await Promise.all([
      (supabaseAdmin.from("retailers") as any)
        .select("*, distributors(name)")
        .eq("id", retailerId)
        .maybeSingle(),
      getCountsForRetailer(supabaseAdmin, retailerId),
      supabaseAdmin
        .from("profiles")
        .select("full_name")
        .eq("retailer_id", retailerId),
    ]);

  if (rErr) throw new Error(rErr.message);
  if (pErr) throw new Error(pErr.message);
  if (!r) throw new Error("Selected retail outlet not found");

  return {
    id: r.id,
    name: r.name,
    ownerName: r.owner_name ?? null,
    phone: r.phone ?? null,
    address: r.address ?? null,
    shippingAddress: r.shipping_address ?? null,
    city: r.city ?? null,
    area: r.area ?? null,
    state: r.state ?? null,
    pincode: r.pincode ?? null,
    gstin: r.gstin ?? null,
    email: r.email ?? null,
    retailerType: r.retailer_type ?? "no_ba",
    distributorId: r.distributor_id ?? null,
    distributorName: r.distributors?.name ?? null,
    outstanding: Number(r.outstanding ?? 0),
    baNames: (profs ?? []).map((p: any) => p.full_name).filter(Boolean),
    counts,
  };
}

function normText(v: string | null | undefined) {
  return (v ?? "").trim().toLowerCase();
}

function normPhone(v: string | null | undefined) {
  const d = (v ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : d;
}

export const getRetailerMergePreview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => pairSchema.parse(d))
  .handler(async ({ data, context }): Promise<RetailerMergePreview> => {
    await assertSuperAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const [source, target] = await Promise.all([
      buildSide(supabaseAdmin, data.sourceId),
      buildSide(supabaseAdmin, data.targetId),
    ]);

    const warnings: string[] = [];
    if (
      normText(source.city) &&
      normText(target.city) &&
      normText(source.city) !== normText(target.city)
    ) {
      warnings.push(
        `City alag hai: "${source.city}" vs "${target.city}" — confirm karein ki yeh alag branch nahi hai.`
      );
    }
    if (
      normPhone(source.phone) &&
      normPhone(target.phone) &&
      normPhone(source.phone) !== normPhone(target.phone)
    ) {
      warnings.push(
        `Phone number alag hai: "${source.phone}" vs "${target.phone}".`
      );
    }
    if (
      source.distributorId &&
      target.distributorId &&
      source.distributorId !== target.distributorId
    ) {
      warnings.push(
        `Distributor alag hai: "${source.distributorName ?? source.distributorId}" vs "${target.distributorName ?? target.distributorId}".`
      );
    }
    if (source.baNames.length > 0 && target.baNames.length > 0) {
      warnings.push(
        `Dono outlets par BAs mapped hain (${source.baNames.join(", ")} + ${target.baNames.join(", ")}) — merge ke baad sab Primary outlet par map ho jayengi.`
      );
    }

    return { source, target, warnings };
  });

export const mergeDuplicateRetailer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => mergeSchema.parse(d))
  .handler(async ({ data, context }): Promise<RetailerMergeResult> => {
    await assertSuperAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const [{ data: sourceRow, error: sErr }, { data: targetRow, error: tErr }] =
      await Promise.all([
        (supabaseAdmin.from("retailers") as any)
          .select("*")
          .eq("id", data.sourceId)
          .maybeSingle(),
        (supabaseAdmin.from("retailers") as any)
          .select("*")
          .eq("id", data.targetId)
          .maybeSingle(),
      ]);

    if (sErr) throw new Error(sErr.message);
    if (tErr) throw new Error(tErr.message);
    if (!sourceRow) throw new Error("Duplicate outlet ab exist nahi karta");
    if (!targetRow) throw new Error("Primary outlet not found");

    const moved: Record<RefTable, number> = {
      profiles: 0,
      visits: 0,
      ba_stock: 0,
      ba_sales: 0,
      ba_stock_moves: 0,
      orders: 0,
      collections: 0,
      claims: 0,
    };

    // 1. Re-point all referencing tables from sourceId -> targetId
    for (const table of REF_TABLES) {
      const { data: updatedRows, error: upErr } = await (
        supabaseAdmin.from(table) as any
      )
        .update({ retailer_id: data.targetId })
        .eq("retailer_id", data.sourceId)
        .select("id");
      if (upErr) {
        throw new Error(`Failed moving ${table}: ${upErr.message}`);
      }
      moved[table] = (updatedRows ?? []).length;
    }

    // 2. Patch target outlet metadata (outstanding sum, missing fields, BA type promotion)
    const patch: Record<string, unknown> = {};
    const updatedFields: string[] = [];

    const sourceOut = Number(sourceRow.outstanding ?? 0);
    if (sourceOut !== 0) {
      patch["outstanding"] = Number(targetRow.outstanding ?? 0) + sourceOut;
      updatedFields.push("outstanding");
    }

    if (
      targetRow.retailer_type === "no_ba" &&
      (sourceRow.retailer_type === "ba" ||
        sourceRow.retailer_type === "rba" ||
        moved.profiles > 0 ||
        moved.ba_stock > 0 ||
        moved.ba_sales > 0)
    ) {
      patch["retailer_type"] =
        sourceRow.retailer_type === "rba" ? "rba" : "ba";
      updatedFields.push("retailer_type");
    }

    if (data.fillMissingFields) {
      const copyableCols = [
        "owner_name",
        "phone",
        "address",
        "shipping_address",
        "city",
        "area",
        "state",
        "pincode",
        "gstin",
        "email",
        "distributor_id",
      ] as const;
      for (const col of copyableCols) {
        const cur = targetRow[col];
        const src = sourceRow[col];
        const curEmpty =
          cur === null || cur === undefined || String(cur).trim() === "";
        const srcHas =
          src !== null && src !== undefined && String(src).trim() !== "";
        if (curEmpty && srcHas) {
          patch[col] = src;
          updatedFields.push(col);
        }
      }
    }

    if (Object.keys(patch).length > 0) {
      const { error: patchErr } = await (supabaseAdmin.from("retailers") as any)
        .update(patch)
        .eq("id", data.targetId);
      if (patchErr) {
        throw new Error(`Failed updating primary outlet: ${patchErr.message}`);
      }
    }

    // 3. Safety verify zero remaining references before deleting duplicate shell
    const remaining = await getCountsForRetailer(supabaseAdmin, data.sourceId);
    const leftOver = Object.entries(remaining).filter(([, c]) => c > 0);
    if (leftOver.length > 0) {
      throw new Error(
        `Safety abort: duplicate outlet still referenced in ${leftOver
          .map(([t, c]) => `${t}(${c})`)
          .join(", ")}`
      );
    }

    // 4. Delete duplicate outlet row
    const { error: delErr } = await (supabaseAdmin.from("retailers") as any)
      .delete()
      .eq("id", data.sourceId);
    if (delErr) {
      throw new Error(`Failed deleting duplicate outlet: ${delErr.message}`);
    }

    const totalMoved = Object.values(moved).reduce((s, n) => s + n, 0);

    return {
      sourceId: data.sourceId,
      targetId: data.targetId,
      sourceName: sourceRow.name,
      targetName: targetRow.name,
      moved,
      updatedFields,
      totalMoved,
    };
  });
