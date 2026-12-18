import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const duplicateCheckSchema = z.object({
  name: z.string().trim().min(1),
  phone: z.string().trim().optional().nullable(),
});

export type DuplicateRetailerMatch = {
  id: string;
  name: string;
  city: string | null;
  area: string | null;
  pincode: string | null;
  phone: string | null;
  distributorName: string | null;
  retailerType: string;
  matchReason: "name" | "phone" | "both";
};

function normalizeStoreName(v: string) {
  return v.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function normalizePhoneTail(v: string | null | undefined) {
  if (!v) return "";
  const digits = v.replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

export const findDuplicateRetailers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => duplicateCheckSchema.parse(d))
  .handler(async ({ data }): Promise<DuplicateRetailerMatch[]> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const normName = normalizeStoreName(data.name);
    const normPhone = normalizePhoneTail(data.phone);
    if (!normName && normPhone.length < 7) return [];

    const allRows: Array<{
      id: string;
      name: string;
      city: string | null;
      area: string | null;
      pincode: string | null;
      phone: string | null;
      retailer_type: string;
      distributors: { name: string } | null;
    }> = [];

    for (let offset = 0; ; offset += 1000) {
      const { data: page, error } = await supabaseAdmin
        .from("retailers")
        .select("id, name, city, area, pincode, phone, retailer_type, distributors(name)")
        .range(offset, offset + 999);
      if (error) throw new Error(error.message);
      const batch = (page ?? []) as typeof allRows;
      allRows.push(...batch);
      if (batch.length < 1000) break;
    }

    const matches: DuplicateRetailerMatch[] = [];
    for (const r of allRows) {
      const rName = normalizeStoreName(r.name || "");
      const rPhone = normalizePhoneTail(r.phone);
      const nameHit = !!normName && rName === normName;
      const phoneHit = normPhone.length >= 8 && rPhone === normPhone;
      if (!nameHit && !phoneHit) continue;
      matches.push({
        id: r.id,
        name: r.name,
        city: r.city,
        area: r.area,
        pincode: r.pincode,
        phone: r.phone,
        distributorName: r.distributors?.name ?? null,
        retailerType: r.retailer_type,
        matchReason: nameHit && phoneHit ? "both" : nameHit ? "name" : "phone",
      });
      if (matches.length >= 10) break;
    }
    return matches;
  });
