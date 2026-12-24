import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  appendVisitMeta,
  cleanDistributorBaseName,
  parseVisitMeta,
  stripVisitMeta,
} from "@/lib/visit-meta";

const VISIT_ALLOWED_ROLES = new Set([
  "bde",
  "ase",
  "asm",
  "manager",
  "business_manager",
  "super_admin",
]);

const BM_ALLOWED_ROLES = new Set(["business_manager", "super_admin"]);
const PARTY_ROLES = new Set(["distributor", "csa", "depot"]);
const OFFICE_ROLES = new Set(["office", "office_manager", "hr"]);

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function toTitleCaseState(raw: string | null | undefined): string {
  const cleaned = (raw ?? "").trim().replace(/\s+/g, " ");
  if (!cleaned) return "";
  return cleaned
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function toIstDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const ms = new Date(iso).getTime();
  if (!Number.isFinite(ms)) return "";
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isUndefinedColumnErr(err: { message?: string; code?: string } | null | undefined): boolean {
  if (!err) return false;
  const m = (err.message ?? "").toLowerCase();
  return err.code === "42703" || m.includes("does not exist") || m.includes("schema cache");
}

async function fetchAll<T>(
  buildPage: (
    fromIdx: number,
    toIdx: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const PAGE = 1000;
  const out: T[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const res = await buildPage(offset, offset + PAGE - 1);
    if (res.error) throw new Error(res.error.message);
    const rows = res.data ?? [];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

const recordAutoVisitSchema = z.object({
  retailerId: z.string().uuid().optional().nullable(),
  distributorVisitName: z.string().trim().optional().nullable(),
  phone: z.string().trim().optional().nullable(),
  address: z.string().trim().optional().nullable(),
  orderId: z.string().uuid().optional().nullable(),
  checkedInAt: z.string().optional().nullable(),
  checkedOutAt: z.string().optional().nullable(),
  lat: z.number().finite().optional().nullable(),
  lng: z.number().finite().optional().nullable(),
  accuracy: z.number().finite().optional().nullable(),
  productive: z.boolean().optional().default(false),
  notes: z.string().optional().nullable(),
});

export const recordAutoVisit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => recordAutoVisitSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const nowIso = new Date().toISOString();
    const checkInIso = data.checkedInAt && !Number.isNaN(Date.parse(data.checkedInAt))
      ? new Date(data.checkedInAt).toISOString()
      : nowIso;
    const rawOutIso = data.checkedOutAt && !Number.isNaN(Date.parse(data.checkedOutAt))
      ? new Date(data.checkedOutAt).toISOString()
      : nowIso;
    const checkOutIso = rawOutIso >= checkInIso ? rawOutIso : checkInIso;
    const cleanNotes = stripVisitMeta(data.notes);
    const hasCoords =
      typeof data.lat === "number" &&
      typeof data.lng === "number" &&
      Number.isFinite(data.lat) &&
      Number.isFinite(data.lng);

    if (data.retailerId) {
      const fullPayload: Record<string, unknown> = {
        salesman_id: context.userId,
        retailer_id: data.retailerId,
        checked_in_at: checkInIso,
        checked_out_at: checkOutIso,
        productive: Boolean(data.productive),
        notes: cleanNotes || null,
        ...(hasCoords ? { lat: data.lat, lng: data.lng } : {}),
        ...(data.orderId ? { order_id: data.orderId } : {}),
      };

      const res = await supabaseAdmin
        .from("visits")
        .insert(fullPayload as never)
        .select("id")
        .single();

      let visitId = res.data?.id ?? null;
      if (res.error) {
        if (!isUndefinedColumnErr(res.error)) {
          throw new Error(res.error.message);
        }
        // Extended columns not pushed yet: persist cleanly using existing columns + structured metadata
        const fallbackNotes = appendVisitMeta(cleanNotes, {
          out: checkOutIso,
          lat: hasCoords ? data.lat : null,
          lng: hasCoords ? data.lng : null,
          orderId: data.orderId ?? null,
        });
        const fbRes = await supabaseAdmin
          .from("visits")
          .insert({
            salesman_id: context.userId,
            retailer_id: data.retailerId,
            checked_in_at: checkInIso,
            productive: Boolean(data.productive),
            notes: fallbackNotes,
          } as never)
          .select("id")
          .single();
        if (fbRes.error) throw new Error(fbRes.error.message);
        visitId = fbRes.data?.id ?? null;
      }

      // Auto-populate retailer lat/lng if missing so shop locations build up organically
      if (hasCoords) {
        const { data: retRow } = await supabaseAdmin
          .from("retailers")
          .select("id, lat, lng")
          .eq("id", data.retailerId)
          .maybeSingle();
        if (retRow && (retRow.lat == null || retRow.lng == null)) {
          await supabaseAdmin
            .from("retailers")
            .update({ lat: data.lat, lng: data.lng } as never)
            .eq("id", data.retailerId);
        }
      }

      // Save throttled GPS ping if user hasn't pinged in the last 90s
      if (hasCoords) {
        const cutoff = new Date(Date.now() - 90 * 1000).toISOString();
        const { data: recentPing } = await supabaseAdmin
          .from("location_pings")
          .select("id")
          .eq("user_id", context.userId)
          .gte("recorded_at", cutoff)
          .limit(1);
        if (!recentPing || recentPing.length === 0) {
          await supabaseAdmin.from("location_pings").insert({
            user_id: context.userId,
            work_date: toIstDate(nowIso) || nowIso.slice(0, 10),
            lat: data.lat!,
            lng: data.lng!,
            accuracy: data.accuracy ?? null,
            recorded_at: nowIso,
          });
        }
      }

      return { ok: true, id: visitId, kind: "shop" as const };
    }

    if (data.distributorVisitName?.trim()) {
      const sanitizedName = cleanDistributorBaseName(data.distributorVisitName) || data.distributorVisitName.trim();
      const fullPayload: Record<string, unknown> = {
        salesman_id: context.userId,
        distributor_id: null,
        distributor_name: sanitizedName,
        phone: data.phone || null,
        address: data.address || null,
        notes: cleanNotes || null,
        visited_at: checkInIso,
        checked_out_at: checkOutIso,
        ...(hasCoords ? { lat: data.lat, lng: data.lng } : {}),
      };

      const res = await supabaseAdmin
        .from("distributor_visits")
        .insert(fullPayload as never)
        .select("id")
        .single();

      let dvId = res.data?.id ?? null;
      if (res.error) {
        if (!isUndefinedColumnErr(res.error)) throw new Error(res.error.message);
        const fallbackNotes = appendVisitMeta(cleanNotes, {
          out: checkOutIso,
          lat: hasCoords ? data.lat : null,
          lng: hasCoords ? data.lng : null,
        });
        const fbRes = await supabaseAdmin
          .from("distributor_visits")
          .insert({
            salesman_id: context.userId,
            distributor_id: null,
            distributor_name: data.distributorVisitName.trim(),
            phone: data.phone || null,
            address: data.address || null,
            notes: fallbackNotes,
            visited_at: checkInIso,
          } as never)
          .select("id")
          .single();
        if (fbRes.error) throw new Error(fbRes.error.message);
        dvId = fbRes.data?.id ?? null;
      }

      return { ok: true, id: dvId, kind: "distributor" as const };
    }

    throw new Error("Either retailerId or distributorVisitName is required");
  });

export type VisitOrderDeal = {
  id: string;
  orderNo: string;
  status: string;
  amount: number;
  createdAt: string;
};

export type ScopedVisitTimelineRow = {
  id: string;
  kind: "shop" | "distributor" | "direct_order";
  workDate: string;
  salesmanId: string;
  salesmanName: string;
  salesmanRole: string;
  dutyPunchIn: string | null;
  dutyPunchOut: string | null;
  partyId: string | null;
  partyName: string;
  city: string;
  state: string;
  distributorName: string;
  checkedInAt: string;
  checkedOutAt: string | null;
  checkoutSource: "exact" | "gps_cluster" | "order_time" | "next_activity" | "unrecorded";
  durationMinutes: number | null;
  productive: boolean;
  notes: string;
  orders: VisitOrderDeal[];
  salesAmount: number;
  collectionAmount: number;
  lat: number | null;
  lng: number | null;
};

export type SalesmanVisitSummaryRow = {
  salesmanId: string;
  salesmanName: string;
  salesmanRole: string;
  state: string;
  totalVisits: number;
  shopVisits: number;
  distributorVisits: number;
  productiveVisits: number;
  uniqueShops: number;
  totalOrders: number;
  salesAmount: number;
  collectionAmount: number;
  avgDurationMinutes: number | null;
  firstVisitAt: string | null;
  lastVisitAt: string | null;
};

export type ScopedMarketVisitsResult = {
  from: string;
  to: string;
  isAllIndia: boolean;
  totalVisits: number;
  shopVisits: number;
  distributorVisits: number;
  productiveVisits: number;
  uniqueOutlets: number;
  salesFromVisits: number;
  totalPeriodSales: number;
  collectionsInPeriod: number;
  avgDurationMinutes: number | null;
  states: string[];
  salesmen: { id: string; name: string; role: string }[];
  timeline: ScopedVisitTimelineRow[];
  salesmanSummaries: SalesmanVisitSummaryRow[];
};

const dateRangeSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const getScopedMarketVisits = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => dateRangeSchema.parse(d))
  .handler(async ({ data, context }): Promise<ScopedMarketVisitsResult> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const from = data.from <= data.to ? data.from : data.to;
    const to = data.from <= data.to ? data.to : data.from;
    // Query slight UTC buffer around IST midnight so late-night/early-morning IST visits never drop
    const fromUtc = new Date(new Date(`${from}T00:00:00+05:30`).getTime() - 60_000).toISOString();
    const toUtc = new Date(new Date(`${to}T23:59:59+05:30`).getTime() + 60_000).toISOString();

    const [
      { data: allRoles, error: rErr },
      { data: allProfiles, error: pErr },
      { data: allAssignments, error: aErr },
      { data: distributors, error: dErr },
      retailers,
    ] = await Promise.all([
      supabaseAdmin.from("user_roles").select("user_id, role"),
      supabaseAdmin
        .from("profiles")
        .select("id, full_name, designation, retailer_id, distributor_id, csa_id, reports_to"),
      supabaseAdmin.from("manager_assignments").select("manager_id, distributor_id, csa_id, member_id"),
      supabaseAdmin.from("distributors").select("id, name, city, state"),
      fetchAll((a, b) =>
        supabaseAdmin
          .from("retailers")
          .select("id, name, city, state, distributor_id, lat, lng")
          .range(a, b),
      ),
    ]);

    if (rErr) throw new Error(rErr.message);
    if (pErr) throw new Error(pErr.message);
    if (aErr) throw new Error(aErr.message);
    if (dErr) throw new Error(dErr.message);

    const rolePriority = (r: string) => {
      if (r === "super_admin") return 100;
      if (r === "business_manager") return 95;
      if (r === "manager") return 90;
      if (r === "asm") return 80;
      if (r === "ase") return 70;
      if (r === "bde") return 60;
      if (r === "salesman") return 40;
      if (r === "ba") return 30;
      return 10;
    };

    const userRolesMap = new Map<string, string[]>();
    const primaryRoleMap = new Map<string, string>();
    for (const r of [...(allRoles ?? [])].sort((a, b) => rolePriority(a.role) - rolePriority(b.role))) {
      const list = userRolesMap.get(r.user_id) ?? [];
      list.push(r.role);
      userRolesMap.set(r.user_id, list);
      primaryRoleMap.set(r.user_id, r.role);
    }

    const callerRoles = userRolesMap.get(context.userId) ?? [];
    if (!callerRoles.some((r) => VISIT_ALLOWED_ROLES.has(r))) {
      throw new Error("Unauthorized: Manager access required");
    }

    const isAllIndia = callerRoles.some((r) => BM_ALLOWED_ROLES.has(r));
    const profileList = allProfiles ?? [];
    const profileMap = new Map(profileList.map((p) => [p.id, p]));
    const employeeProfiles = profileList.filter((p) => {
      const rs = userRolesMap.get(p.id) ?? [];
      if (rs.some((r) => PARTY_ROLES.has(r))) return false;
      if (p.designation && PARTY_ROLES.has(p.designation.toLowerCase())) return false;
      return true;
    });

    const teamEmployeeIds = new Set<string>();
    const distIds = new Set<string>();

    if (isAllIndia) {
      for (const p of employeeProfiles) teamEmployeeIds.add(p.id);
      for (const d of distributors ?? []) distIds.add(d.id);
    } else {
      const downline = new Set<string>([context.userId]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const p of employeeProfiles) {
          if (p.reports_to && downline.has(p.reports_to) && !downline.has(p.id)) {
            downline.add(p.id);
            grew = true;
          }
        }
      }
      for (const id of downline) {
        if (id !== context.userId) teamEmployeeIds.add(id);
      }
      teamEmployeeIds.add(context.userId);
      const asgs = (allAssignments ?? []).filter((a) => !!a.manager_id && downline.has(a.manager_id));
      for (const a of asgs) {
        if (a.member_id) teamEmployeeIds.add(a.member_id);
        if (a.distributor_id) distIds.add(a.distributor_id);
      }
      for (const p of profileList) {
        if ((downline.has(p.id) || (!!p.reports_to && downline.has(p.reports_to))) && p.distributor_id) {
          distIds.add(p.distributor_id);
        }
      }
    }

    const retailerMap = new Map(retailers.map((r) => [r.id, r]));
    const distMap = new Map((distributors ?? []).map((d) => [d.id, d]));
    const scopedRetailerIds = new Set(
      retailers.filter((r) => !!r.distributor_id && distIds.has(r.distributor_id)).map((r) => r.id),
    );

    // Fetch visits (graceful extended vs base select) + distributor_visits + orders + collections + attendance + pings
    const loadVisits = async () => {
      try {
        return await fetchAll<{
          id: string;
          salesman_id: string;
          retailer_id: string;
          checked_in_at: string;
          checked_out_at?: string | null;
          lat?: number | null;
          lng?: number | null;
          order_id?: string | null;
          productive: boolean;
          notes: string | null;
        }>((a, b) =>
          supabaseAdmin
            .from("visits")
            .select("id, salesman_id, retailer_id, checked_in_at, checked_out_at, lat, lng, order_id, productive, notes")
            .gte("checked_in_at", fromUtc)
            .lte("checked_in_at", toUtc)
            .order("checked_in_at", { ascending: false })
            .range(a, b) as never,
        );
      } catch {
        return await fetchAll<{
          id: string;
          salesman_id: string;
          retailer_id: string;
          checked_in_at: string;
          productive: boolean;
          notes: string | null;
        }>((a, b) =>
          supabaseAdmin
            .from("visits")
            .select("id, salesman_id, retailer_id, checked_in_at, productive, notes")
            .gte("checked_in_at", fromUtc)
            .lte("checked_in_at", toUtc)
            .order("checked_in_at", { ascending: false })
            .range(a, b),
        );
      }
    };

    const loadDistVisits = async () => {
      try {
        return await fetchAll<{
          id: string;
          salesman_id: string;
          distributor_id: string | null;
          distributor_name: string;
          phone: string | null;
          address: string | null;
          notes: string | null;
          visited_at: string;
          checked_out_at?: string | null;
          lat?: number | null;
          lng?: number | null;
        }>((a, b) =>
          supabaseAdmin
            .from("distributor_visits")
            .select("id, salesman_id, distributor_id, distributor_name, phone, address, notes, visited_at, checked_out_at, lat, lng")
            .gte("visited_at", fromUtc)
            .lte("visited_at", toUtc)
            .order("visited_at", { ascending: false })
            .range(a, b) as never,
        );
      } catch {
        return await fetchAll<{
          id: string;
          salesman_id: string;
          distributor_id: string | null;
          distributor_name: string;
          phone: string | null;
          address: string | null;
          notes: string | null;
          visited_at: string;
        }>((a, b) =>
          supabaseAdmin
            .from("distributor_visits")
            .select("id, salesman_id, distributor_id, distributor_name, phone, address, notes, visited_at")
            .gte("visited_at", fromUtc)
            .lte("visited_at", toUtc)
            .order("visited_at", { ascending: false })
            .range(a, b),
        );
      }
    };

    const [rawVisits, rawDistVisits, rawOrders, rawCollections, rawAtt, rawPings] = await Promise.all([
      loadVisits(),
      loadDistVisits(),
      fetchAll((a, b) =>
        supabaseAdmin
          .from("orders")
          .select("id, order_no, kind, status, total_amount, created_at, retailer_id, distributor_id, salesman_id")
          .gte("created_at", fromUtc)
          .lte("created_at", toUtc)
          .range(a, b),
      ),
      fetchAll((a, b) =>
        supabaseAdmin
          .from("collections")
          .select("id, amount, mode, status, created_at, retailer_id, salesman_id")
          .gte("created_at", fromUtc)
          .lte("created_at", toUtc)
          .range(a, b),
      ),
      fetchAll((a, b) =>
        supabaseAdmin
          .from("attendance")
          .select("user_id, work_date, punch_in, punch_out")
          .gte("work_date", from)
          .lte("work_date", to)
          .range(a, b),
      ),
      fetchAll((a, b) =>
        supabaseAdmin
          .from("location_pings")
          .select("user_id, work_date, lat, lng, recorded_at")
          .gte("work_date", from)
          .lte("work_date", to)
          .order("recorded_at", { ascending: true })
          .range(a, b),
      ),
    ]);

    const inScopeUser = (uid: string | null | undefined) => !!uid && teamEmployeeIds.has(uid);
    const inScopeRetailer = (rid: string | null | undefined) => !!rid && scopedRetailerIds.has(rid);

    const visits = rawVisits.filter((v) => {
      const wd = toIstDate(v.checked_in_at);
      if (wd < from || wd > to) return false;
      return isAllIndia || inScopeUser(v.salesman_id) || inScopeRetailer(v.retailer_id);
    });

    const distVisits = rawDistVisits.filter((dv) => {
      const wd = toIstDate(dv.visited_at);
      if (wd < from || wd > to) return false;
      return isAllIndia || inScopeUser(dv.salesman_id) || (!!dv.distributor_id && distIds.has(dv.distributor_id));
    });

    const orders = rawOrders.filter((o) => {
      if (o.status === "rejected") return false;
      const wd = toIstDate(o.created_at);
      if (wd < from || wd > to) return false;
      return (
        isAllIndia ||
        inScopeUser(o.salesman_id) ||
        inScopeRetailer(o.retailer_id) ||
        (!!o.distributor_id && distIds.has(o.distributor_id))
      );
    });

    const collections = rawCollections.filter((c) => {
      const wd = toIstDate(c.created_at);
      if (wd < from || wd > to) return false;
      return isAllIndia || inScopeUser(c.salesman_id) || inScopeRetailer(c.retailer_id);
    });

    // Lookup maps
    const attMap = new Map<string, { punchIn: string | null; punchOut: string | null }>();
    for (const a of rawAtt) {
      attMap.set(`${a.user_id}|${a.work_date}`, {
        punchIn: a.punch_in,
        punchOut: a.punch_out,
      });
    }

    const pingsByUserDay = new Map<string, { lat: number; lng: number; ms: number; iso: string }[]>();
    for (const pg of rawPings) {
      const k = `${pg.user_id}|${pg.work_date}`;
      const list = pingsByUserDay.get(k) ?? [];
      list.push({
        lat: Number(pg.lat),
        lng: Number(pg.lng),
        ms: new Date(pg.recorded_at).getTime(),
        iso: pg.recorded_at,
      });
      pingsByUserDay.set(k, list);
    }

    // Group chronological events per (salesman, workDate) to find next activity if exact checkout missing
    const dayActivitiesByUser = new Map<string, { id: string; ms: number; iso: string }[]>();
    for (const v of visits) {
      const k = `${v.salesman_id}|${toIstDate(v.checked_in_at)}`;
      const list = dayActivitiesByUser.get(k) ?? [];
      list.push({ id: v.id, ms: new Date(v.checked_in_at).getTime(), iso: v.checked_in_at });
      dayActivitiesByUser.set(k, list);
    }
    for (const dv of distVisits) {
      const k = `${dv.salesman_id}|${toIstDate(dv.visited_at)}`;
      const list = dayActivitiesByUser.get(k) ?? [];
      list.push({ id: `dv-${dv.id}`, ms: new Date(dv.visited_at).getTime(), iso: dv.visited_at });
      dayActivitiesByUser.set(k, list);
    }
    for (const [, list] of dayActivitiesByUser.entries()) {
      list.sort((a, b) => a.ms - b.ms);
    }

    // Orders by (salesman|retailer|workDate) AND by orderId
    const ordersByShopDay = new Map<string, typeof orders>();
    const orderById = new Map(orders.map((o) => [o.id, o]));
    for (const o of orders) {
      if (!o.salesman_id || !o.retailer_id) continue;
      const k = `${o.salesman_id}|${o.retailer_id}|${toIstDate(o.created_at)}`;
      const list = ordersByShopDay.get(k) ?? [];
      list.push(o);
      ordersByShopDay.set(k, list);
    }

    // Collections by (salesman|retailer|workDate)
    const collByShopDay = new Map<string, number>();
    const collTotalBySalesman = new Map<string, number>();
    for (const c of collections) {
      const amt = Number(c.amount ?? 0);
      if (c.salesman_id) {
        collTotalBySalesman.set(c.salesman_id, (collTotalBySalesman.get(c.salesman_id) ?? 0) + amt);
      }
      if (c.salesman_id && c.retailer_id) {
        const k = `${c.salesman_id}|${c.retailer_id}|${toIstDate(c.created_at)}`;
        collByShopDay.set(k, (collByShopDay.get(k) ?? 0) + amt);
      }
    }

    const assignedOrderIds = new Set<string>();
    const assignedCollKeys = new Set<string>();
    const timeline: ScopedVisitTimelineRow[] = [];

    // 1. Retailer Shop Visits
    for (const v of visits) {
      const wd = toIstDate(v.checked_in_at);
      const sm = profileMap.get(v.salesman_id);
      const ret = retailerMap.get(v.retailer_id);
      const dist = ret?.distributor_id ? distMap.get(ret.distributor_id) : undefined;
      const duty = attMap.get(`${v.salesman_id}|${wd}`);
      const meta = parseVisitMeta(v.notes);
      const cleanNotes = stripVisitMeta(v.notes);

      const lat =
        (v as { lat?: number | null }).lat ??
        meta.lat ??
        (ret?.lat != null ? Number(ret.lat) : null);
      const lng =
        (v as { lng?: number | null }).lng ??
        meta.lng ??
        (ret?.lng != null ? Number(ret.lng) : null);

      const exactOrderId = (v as { order_id?: string | null }).order_id ?? meta.orderId ?? null;
      const matchedOrders: VisitOrderDeal[] = [];
      if (exactOrderId && orderById.has(exactOrderId) && !assignedOrderIds.has(exactOrderId)) {
        const o = orderById.get(exactOrderId)!;
        assignedOrderIds.add(o.id);
        matchedOrders.push({
          id: o.id,
          orderNo: o.order_no,
          status: o.status,
          amount: Number(o.total_amount ?? 0),
          createdAt: o.created_at,
        });
      }

      const shopDayKey = `${v.salesman_id}|${v.retailer_id}|${wd}`;
      const dayOrders = ordersByShopDay.get(shopDayKey) ?? [];
      for (const o of dayOrders) {
        if (assignedOrderIds.has(o.id)) continue;
        // Link orders booked around or on this visit (only assign each order once to avoid double count)
        if (!exactOrderId) {
          assignedOrderIds.add(o.id);
          matchedOrders.push({
            id: o.id,
            orderNo: o.order_no,
            status: o.status,
            amount: Number(o.total_amount ?? 0),
            createdAt: o.created_at,
          });
        }
      }

      let collAmt = 0;
      if (!assignedCollKeys.has(shopDayKey)) {
        collAmt = collByShopDay.get(shopDayKey) ?? 0;
        assignedCollKeys.add(shopDayKey);
      }

      // Resolve Out Time & Duration cleanly
      const inMs = new Date(v.checked_in_at).getTime();
      let checkedOutAt: string | null =
        (v as { checked_out_at?: string | null }).checked_out_at ?? meta.out ?? null;
      let checkoutSource: ScopedVisitTimelineRow["checkoutSource"] = checkedOutAt ? "exact" : "unrecorded";

      if (!checkedOutAt && matchedOrders.length > 0) {
        const latestOrd = [...matchedOrders].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0]!;
        const ordMs = new Date(latestOrd.createdAt).getTime();
        if (ordMs >= inMs && ordMs - inMs <= 2 * 60 * 60 * 1000) {
          checkedOutAt = latestOrd.createdAt;
          checkoutSource = "order_time";
        }
      }

      if (!checkedOutAt && lat != null && lng != null) {
        const dayPings = pingsByUserDay.get(`${v.salesman_id}|${wd}`) ?? [];
        const nearby = dayPings.filter(
          (pg) => pg.ms >= inMs - 60_000 && pg.ms <= inMs + 2 * 60 * 60 * 1000 && haversineMeters(lat, lng, pg.lat, pg.lng) <= 250,
        );
        if (nearby.length > 0) {
          const lastNearby = nearby[nearby.length - 1]!;
          if (lastNearby.ms > inMs) {
            checkedOutAt = lastNearby.iso;
            checkoutSource = "gps_cluster";
          }
        }
      }

      if (!checkedOutAt) {
        const acts = dayActivitiesByUser.get(`${v.salesman_id}|${wd}`) ?? [];
        const idx = acts.findIndex((a) => a.id === v.id);
        const nextAct = idx >= 0 ? acts[idx + 1] : undefined;
        if (nextAct && nextAct.ms > inMs && nextAct.ms - inMs <= 45 * 60 * 1000) {
          checkedOutAt = nextAct.iso;
          checkoutSource = "next_activity";
        }
      }

      const durMins =
        checkedOutAt && new Date(checkedOutAt).getTime() >= inMs
          ? Math.max(1, Math.round((new Date(checkedOutAt).getTime() - inMs) / 60_000))
          : null;

      // Nearest GPS ping at check-in if coordinates still missing
      let finalLat = lat;
      let finalLng = lng;
      if (finalLat == null || finalLng == null) {
        const dayPings = pingsByUserDay.get(`${v.salesman_id}|${wd}`) ?? [];
        let bestDist = Infinity;
        let bestPing: (typeof dayPings)[number] | null = null;
        for (const pg of dayPings) {
          const diff = Math.abs(pg.ms - inMs);
          if (diff <= 15 * 60 * 1000 && diff < bestDist) {
            bestDist = diff;
            bestPing = pg;
          }
        }
        if (bestPing) {
          finalLat = bestPing.lat;
          finalLng = bestPing.lng;
        }
      }

      timeline.push({
        id: v.id,
        kind: "shop",
        workDate: wd,
        salesmanId: v.salesman_id,
        salesmanName: sm?.full_name || "Team",
        salesmanRole: primaryRoleMap.get(v.salesman_id) ?? "salesman",
        dutyPunchIn: duty?.punchIn ?? null,
        dutyPunchOut: duty?.punchOut ?? null,
        partyId: v.retailer_id,
        partyName: ret?.name ?? "Shop",
        city: ret?.city?.trim() || dist?.city?.trim() || "—",
        state: toTitleCaseState(ret?.state) || toTitleCaseState(dist?.state) || "Unspecified",
        distributorName: dist?.name ?? "—",
        checkedInAt: v.checked_in_at,
        checkedOutAt,
        checkoutSource,
        durationMinutes: durMins,
        productive: Boolean(v.productive) || matchedOrders.length > 0,
        notes: cleanNotes,
        orders: matchedOrders,
        salesAmount: matchedOrders.reduce((s, o) => s + o.amount, 0),
        collectionAmount: collAmt,
        lat: finalLat,
        lng: finalLng,
      });
    }

    // 2. Distributor / CSA Visits
    for (const dv of distVisits) {
      const wd = toIstDate(dv.visited_at);
      const sm = profileMap.get(dv.salesman_id);
      const dist = dv.distributor_id ? distMap.get(dv.distributor_id) : undefined;
      const duty = attMap.get(`${dv.salesman_id}|${wd}`);
      const meta = parseVisitMeta(dv.notes);
      const cleanNotes = stripVisitMeta(dv.notes);

      const inMs = new Date(dv.visited_at).getTime();
      let checkedOutAt: string | null =
        (dv as { checked_out_at?: string | null }).checked_out_at ?? meta.out ?? null;
      let checkoutSource: ScopedVisitTimelineRow["checkoutSource"] = checkedOutAt ? "exact" : "unrecorded";
      if (!checkedOutAt) {
        const acts = dayActivitiesByUser.get(`${dv.salesman_id}|${wd}`) ?? [];
        const idx = acts.findIndex((a) => a.id === `dv-${dv.id}`);
        const nextAct = idx >= 0 ? acts[idx + 1] : undefined;
        if (nextAct && nextAct.ms > inMs && nextAct.ms - inMs <= 45 * 60 * 1000) {
          checkedOutAt = nextAct.iso;
          checkoutSource = "next_activity";
        }
      }
      const durMins =
        checkedOutAt && new Date(checkedOutAt).getTime() >= inMs
          ? Math.max(1, Math.round((new Date(checkedOutAt).getTime() - inMs) / 60_000))
          : null;

      let lat = (dv as { lat?: number | null }).lat ?? meta.lat ?? null;
      let lng = (dv as { lng?: number | null }).lng ?? meta.lng ?? null;
      if (lat == null || lng == null) {
        const dayPings = pingsByUserDay.get(`${dv.salesman_id}|${wd}`) ?? [];
        let bestDiff = Infinity;
        for (const pg of dayPings) {
          const dMs = Math.abs(pg.ms - inMs);
          if (dMs <= 15 * 60 * 1000 && dMs < bestDiff) {
            bestDiff = dMs;
            lat = pg.lat;
            lng = pg.lng;
          }
        }
      }

      timeline.push({
        id: `dv-${dv.id}`,
        kind: "distributor",
        workDate: wd,
        salesmanId: dv.salesman_id,
        salesmanName: sm?.full_name || "Team",
        salesmanRole: primaryRoleMap.get(dv.salesman_id) ?? "salesman",
        dutyPunchIn: duty?.punchIn ?? null,
        dutyPunchOut: duty?.punchOut ?? null,
        partyId: dv.distributor_id ?? null,
        partyName: cleanDistributorBaseName(dv.distributor_name) || dv.distributor_name,
        city: dv.address?.trim() || dist?.city?.trim() || "—",
        state: toTitleCaseState(dist?.state) || "Unspecified",
        distributorName: "Distributor / CSA Visit",
        checkedInAt: dv.visited_at,
        checkedOutAt,
        checkoutSource,
        durationMinutes: durMins,
        productive: false,
        notes: [cleanNotes, dv.phone ? `Ph: ${dv.phone}` : null].filter(Boolean).join(" · "),
        orders: [],
        salesAmount: 0,
        collectionAmount: 0,
        lat,
        lng,
      });
    }

    // 3. Secondary Orders booked directly where no visits row existed (so deals & sales show clearly)
    for (const o of orders) {
      if (assignedOrderIds.has(o.id) || !o.salesman_id || !o.retailer_id) continue;
      if (o.kind !== "secondary") continue;
      const wd = toIstDate(o.created_at);
      const sm = profileMap.get(o.salesman_id);
      const ret = retailerMap.get(o.retailer_id);
      const dist = ret?.distributor_id ? distMap.get(ret.distributor_id) : undefined;
      const duty = attMap.get(`${o.salesman_id}|${wd}`);
      const shopDayKey = `${o.salesman_id}|${o.retailer_id}|${wd}`;
      let collAmt = 0;
      if (!assignedCollKeys.has(shopDayKey)) {
        collAmt = collByShopDay.get(shopDayKey) ?? 0;
        assignedCollKeys.add(shopDayKey);
      }

      timeline.push({
        id: `ord-${o.id}`,
        kind: "direct_order",
        workDate: wd,
        salesmanId: o.salesman_id,
        salesmanName: sm?.full_name || "Team",
        salesmanRole: primaryRoleMap.get(o.salesman_id) ?? "salesman",
        dutyPunchIn: duty?.punchIn ?? null,
        dutyPunchOut: duty?.punchOut ?? null,
        partyId: o.retailer_id,
        partyName: ret?.name ?? "Shop",
        city: ret?.city?.trim() || dist?.city?.trim() || "—",
        state: toTitleCaseState(ret?.state) || toTitleCaseState(dist?.state) || "Unspecified",
        distributorName: dist?.name ?? "—",
        checkedInAt: o.created_at,
        checkedOutAt: o.created_at,
        checkoutSource: "order_time",
        durationMinutes: null,
        productive: true,
        notes: `Order booked directly (${o.order_no})`,
        orders: [
          {
            id: o.id,
            orderNo: o.order_no,
            status: o.status,
            amount: Number(o.total_amount ?? 0),
            createdAt: o.created_at,
          },
        ],
        salesAmount: Number(o.total_amount ?? 0),
        collectionAmount: collAmt,
        lat: ret?.lat != null ? Number(ret.lat) : null,
        lng: ret?.lng != null ? Number(ret.lng) : null,
      });
    }

    timeline.sort((a, b) => (a.checkedInAt < b.checkedInAt ? 1 : -1));

    // Build Salesman Summary
    const sumMap = new Map<
      string,
      SalesmanVisitSummaryRow & { _shops: Set<string>; _durSum: number; _durCount: number }
    >();
    const totalSalesBySalesman = new Map<string, number>();
    const totalOrdersBySalesman = new Map<string, number>();
    for (const o of orders) {
      if (!o.salesman_id) continue;
      totalSalesBySalesman.set(o.salesman_id, (totalSalesBySalesman.get(o.salesman_id) ?? 0) + Number(o.total_amount ?? 0));
      totalOrdersBySalesman.set(o.salesman_id, (totalOrdersBySalesman.get(o.salesman_id) ?? 0) + 1);
    }

    for (const row of timeline) {
      let s = sumMap.get(row.salesmanId);
      if (!s) {
        s = {
          salesmanId: row.salesmanId,
          salesmanName: row.salesmanName,
          salesmanRole: row.salesmanRole,
          state: row.state,
          totalVisits: 0,
          shopVisits: 0,
          distributorVisits: 0,
          productiveVisits: 0,
          uniqueShops: 0,
          totalOrders: totalOrdersBySalesman.get(row.salesmanId) ?? 0,
          salesAmount: totalSalesBySalesman.get(row.salesmanId) ?? 0,
          collectionAmount: collTotalBySalesman.get(row.salesmanId) ?? 0,
          avgDurationMinutes: null,
          firstVisitAt: null,
          lastVisitAt: null,
          _shops: new Set<string>(),
          _durSum: 0,
          _durCount: 0,
        };
        sumMap.set(row.salesmanId, s);
      }
      if (s.state === "Unspecified" && row.state !== "Unspecified") s.state = row.state;
      if (row.kind !== "direct_order") s.totalVisits += 1;
      if (row.kind === "shop") s.shopVisits += 1;
      if (row.kind === "distributor") s.distributorVisits += 1;
      if (row.productive) s.productiveVisits += 1;
      if (row.partyId) s._shops.add(row.partyId);
      if (row.durationMinutes != null) {
        s._durSum += row.durationMinutes;
        s._durCount += 1;
      }
      if (!s.firstVisitAt || row.checkedInAt < s.firstVisitAt) s.firstVisitAt = row.checkedInAt;
      if (!s.lastVisitAt || row.checkedInAt > s.lastVisitAt) s.lastVisitAt = row.checkedInAt;
    }

    const salesmanSummaries: SalesmanVisitSummaryRow[] = Array.from(sumMap.values())
      .map(({ _shops, _durSum, _durCount, ...rest }) => ({
        ...rest,
        uniqueShops: _shops.size,
        avgDurationMinutes: _durCount > 0 ? Math.round(_durSum / _durCount) : null,
      }))
      .sort((a, b) => b.totalVisits - a.totalVisits || b.salesAmount - a.salesAmount);

    const states = Array.from(
      new Set(timeline.map((t) => t.state).filter((x) => x && x !== "Unspecified")),
    ).sort();

    const salesmen = salesmanSummaries.map((s) => ({
      id: s.salesmanId,
      name: s.salesmanName,
      role: s.salesmanRole,
    }));

    const shopVisitRows = timeline.filter((t) => t.kind === "shop");
    const distVisitRows = timeline.filter((t) => t.kind === "distributor");
    const allDur = timeline.map((t) => t.durationMinutes).filter((d): d is number => d != null);
    const uniqueOutlets = new Set(shopVisitRows.map((t) => t.partyId).filter(Boolean)).size;

    return {
      from,
      to,
      isAllIndia,
      totalVisits: shopVisitRows.length + distVisitRows.length,
      shopVisits: shopVisitRows.length,
      distributorVisits: distVisitRows.length,
      productiveVisits: timeline.filter((t) => t.kind !== "direct_order" && t.productive).length,
      uniqueOutlets,
      salesFromVisits: timeline.reduce((s, t) => s + t.salesAmount, 0),
      totalPeriodSales: orders.reduce((s, o) => s + Number(o.total_amount ?? 0), 0),
      collectionsInPeriod: collections.reduce((s, c) => s + Number(c.amount ?? 0), 0),
      avgDurationMinutes: allDur.length
        ? Math.round(allDur.reduce((s, d) => s + d, 0) / allDur.length)
        : null,
      states,
      salesmen,
      timeline,
      salesmanSummaries,
    };
  });

export type RegionSummaryRow = {
  state: string;
  distributors: number;
  retailers: number;
  secondarySales: number;
  primarySales: number;
  collections: number;
  baSales: number;
  visits: number;
  outstanding: number;
  activeTeam: number;
};

export type OfficeDailyLogRow = {
  userId: string;
  name: string;
  role: string;
  designation: string;
  workDate: string;
  punchIn: string | null;
  punchOut: string | null;
  hoursLabel: string;
  status: "working" | "completed" | "absent_no_punch";
  checkoutNote: string;
  tasksDone: number;
  tasksTotal: number;
  ratingStars: number | null;
  ratingNote: string;
  otherWorkCount: number;
};

export type OfficeEmployeeScoreRow = {
  userId: string;
  name: string;
  role: string;
  designation: string;
  isInactive: boolean;
  presentDays: number;
  totalMinutes: number;
  tasksAssigned: number;
  tasksDone: number;
  avgStars: number | null;
  ratedDays: number;
  influencerCount: number;
  baAppointmentCount: number;
  socialCount: number;
  complianceCount: number;
  barcodeCount: number;
  lastCheckoutNote: string;
  lastPunchIn: string | null;
};

export type BusinessManagerOverviewResult = {
  from: string;
  to: string;
  allIndia: {
    totalDistributors: number;
    totalCsas: number;
    totalRetailers: number;
    activeFieldTeam: number;
    secondarySales: number;
    secondaryCount: number;
    primarySales: number;
    primaryCount: number;
    collections: number;
    baSales: number;
    distOutstanding: number;
    retailerOutstanding: number;
    totalVisits: number;
    regions: RegionSummaryRow[];
  };
  office: {
    totalStaff: number;
    presentInRangeDays: number;
    workingToday: number;
    tasksAssigned: number;
    tasksDone: number;
    dailyLogs: OfficeDailyLogRow[];
    employees: OfficeEmployeeScoreRow[];
  };
};

export const getBusinessManagerOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => dateRangeSchema.parse(d))
  .handler(async ({ data, context }): Promise<BusinessManagerOverviewResult> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const from = data.from <= data.to ? data.from : data.to;
    const to = data.from <= data.to ? data.to : data.from;
    const fromUtc = new Date(new Date(`${from}T00:00:00+05:30`).getTime() - 60_000).toISOString();
    const toUtc = new Date(new Date(`${to}T23:59:59+05:30`).getTime() + 60_000).toISOString();
    const todayIst = toIstDate(new Date().toISOString());

    const { data: callerRolesRes, error: callerErr } = await supabaseAdmin
      .from("user_roles")
      .select("role")
      .eq("user_id", context.userId);
    if (callerErr) throw new Error(callerErr.message);
    if (!(callerRolesRes ?? []).some((r) => BM_ALLOWED_ROLES.has(r.role))) {
      throw new Error("Unauthorized: Business Manager / Super Admin access required");
    }

    const [
      { data: allRoles },
      { data: allProfiles },
      { data: empDetails },
      { data: distributors },
      { data: csas },
      retailers,
      orders,
      collections,
      baSales,
      visits,
      distVisits,
      attendance,
      { data: officeTasks },
      { data: officeReviews },
      { data: influencers },
      { data: baAppts },
      { data: socialRows },
      { data: complianceRows },
      { data: barcodeRows },
    ] = await Promise.all([
      supabaseAdmin.from("user_roles").select("user_id, role"),
      supabaseAdmin
        .from("profiles")
        .select("id, full_name, designation, retailer_id, distributor_id, reports_to"),
      supabaseAdmin.from("employee_details").select("user_id, status, city, state"),
      supabaseAdmin.from("distributors").select("id, name, city, state, outstanding"),
      supabaseAdmin.from("csas").select("id, name, city, state"),
      fetchAll((a, b) =>
        supabaseAdmin.from("retailers").select("id, distributor_id, city, state, outstanding").range(a, b),
      ),
      fetchAll((a, b) =>
        supabaseAdmin
          .from("orders")
          .select("id, kind, status, total_amount, distributor_id, retailer_id, salesman_id, created_at")
          .gte("created_at", fromUtc)
          .lte("created_at", toUtc)
          .range(a, b),
      ),
      fetchAll((a, b) =>
        supabaseAdmin
          .from("collections")
          .select("id, amount, status, retailer_id, salesman_id, created_at")
          .gte("created_at", fromUtc)
          .lte("created_at", toUtc)
          .range(a, b),
      ),
      fetchAll((a, b) =>
        supabaseAdmin
          .from("ba_sales")
          .select("id, ba_id, retailer_id, amount, sale_date")
          .gte("sale_date", from)
          .lte("sale_date", to)
          .range(a, b),
      ),
      fetchAll((a, b) =>
        supabaseAdmin
          .from("visits")
          .select("id, retailer_id, salesman_id, checked_in_at")
          .gte("checked_in_at", fromUtc)
          .lte("checked_in_at", toUtc)
          .range(a, b),
      ),
      fetchAll((a, b) =>
        supabaseAdmin
          .from("distributor_visits")
          .select("id, distributor_id, salesman_id, visited_at")
          .gte("visited_at", fromUtc)
          .lte("visited_at", toUtc)
          .range(a, b),
      ),
      fetchAll((a, b) =>
        supabaseAdmin
          .from("attendance")
          .select("user_id, work_date, punch_in, punch_out, checkout_note")
          .gte("work_date", from)
          .lte("work_date", to)
          .order("work_date", { ascending: false })
          .range(a, b),
      ),
      supabaseAdmin
        .from("office_tasks")
        .select("id, assigned_to, task_date, status, rating, title")
        .gte("task_date", from)
        .lte("task_date", to),
      supabaseAdmin
        .from("office_day_reviews")
        .select("user_id, work_date, stars, note")
        .gte("work_date", from)
        .lte("work_date", to),
      supabaseAdmin
        .from("influencer_appointments")
        .select("created_by, created_at")
        .gte("created_at", fromUtc)
        .lte("created_at", toUtc),
      supabaseAdmin
        .from("ba_appointments")
        .select("created_by, created_at")
        .gte("created_at", fromUtc)
        .lte("created_at", toUtc),
      supabaseAdmin
        .from("social_media_calendar")
        .select("created_by, entry_date")
        .gte("entry_date", from)
        .lte("entry_date", to),
      supabaseAdmin
        .from("account_compliance")
        .select("created_by, created_at")
        .gte("created_at", fromUtc)
        .lte("created_at", toUtc),
      supabaseAdmin
        .from("barcodes")
        .select("created_by, created_at")
        .gte("created_at", fromUtc)
        .lte("created_at", toUtc),
    ]);

    const userRolesMap = new Map<string, string[]>();
    for (const r of allRoles ?? []) {
      const l = userRolesMap.get(r.user_id) ?? [];
      l.push(r.role);
      userRolesMap.set(r.user_id, l);
    }
    const empDetMap = new Map((empDetails ?? []).map((e) => [e.user_id, e]));
    const distMap = new Map((distributors ?? []).map((d) => [d.id, d]));
    const retMap = new Map(retailers.map((r) => [r.id, r]));

    const stateOfRetailer = (rid: string | null | undefined): string => {
      if (!rid) return "Unspecified";
      const r = retMap.get(rid);
      const d = r?.distributor_id ? distMap.get(r.distributor_id) : undefined;
      return (
        toTitleCaseState(r?.state) ||
        toTitleCaseState(d?.state) ||
        toTitleCaseState(r?.city) ||
        "Unspecified"
      );
    };
    const stateOfDist = (did: string | null | undefined): string => {
      if (!did) return "Unspecified";
      const d = distMap.get(did);
      return toTitleCaseState(d?.state) || toTitleCaseState(d?.city) || "Unspecified";
    };

    const regionMap = new Map<string, RegionSummaryRow & { _team: Set<string> }>();
    const ensureRegion = (st: string) => {
      const key = st || "Unspecified";
      let r = regionMap.get(key);
      if (!r) {
        r = {
          state: key,
          distributors: 0,
          retailers: 0,
          secondarySales: 0,
          primarySales: 0,
          collections: 0,
          baSales: 0,
          visits: 0,
          outstanding: 0,
          activeTeam: 0,
          _team: new Set<string>(),
        };
        regionMap.set(key, r);
      }
      return r;
    };

    for (const d of distributors ?? []) {
      const reg = ensureRegion(stateOfDist(d.id));
      reg.distributors += 1;
      reg.outstanding += Number(d.outstanding ?? 0);
    }
    for (const r of retailers) {
      const reg = ensureRegion(stateOfRetailer(r.id));
      reg.retailers += 1;
      reg.outstanding += Number(r.outstanding ?? 0);
    }

    const activeFieldTeam = (allProfiles ?? []).filter((p) => {
      const rs = userRolesMap.get(p.id) ?? [];
      if (rs.some((r) => PARTY_ROLES.has(r) || OFFICE_ROLES.has(r))) return false;
      const st = (empDetMap.get(p.id)?.status ?? "active").trim().toLowerCase();
      return st !== "inactive";
    });
    for (const p of activeFieldTeam) {
      const det = empDetMap.get(p.id);
      const st =
        toTitleCaseState(det?.state) ||
        toTitleCaseState(det?.city) ||
        stateOfDist(p.distributor_id);
      ensureRegion(st)._team.add(p.id);
    }

    const validOrders = orders.filter((o) => {
      if (o.status === "rejected") return false;
      const wd = toIstDate(o.created_at);
      return wd >= from && wd <= to;
    });

    let secondarySales = 0;
    let secondaryCount = 0;
    let primarySales = 0;
    let primaryCount = 0;
    for (const o of validOrders) {
      const amt = Number(o.total_amount ?? 0);
      const reg = ensureRegion(o.retailer_id ? stateOfRetailer(o.retailer_id) : stateOfDist(o.distributor_id));
      if (o.kind === "secondary") {
        secondarySales += amt;
        secondaryCount += 1;
        reg.secondarySales += amt;
      } else if (o.kind === "primary") {
        primarySales += amt;
        primaryCount += 1;
        reg.primarySales += amt;
      }
    }

    let collectionsTotal = 0;
    for (const c of collections) {
      const wd = toIstDate(c.created_at);
      if (wd < from || wd > to) continue;
      const amt = Number(c.amount ?? 0);
      collectionsTotal += amt;
      ensureRegion(stateOfRetailer(c.retailer_id)).collections += amt;
    }

    let baSalesTotal = 0;
    for (const bs of baSales) {
      const amt = Number(bs.amount ?? 0);
      baSalesTotal += amt;
      ensureRegion(stateOfRetailer(bs.retailer_id)).baSales += amt;
    }

    const visitsFiltered = visits.filter((v) => {
      const wd = toIstDate(v.checked_in_at);
      return wd >= from && wd <= to;
    });
    const distVisitsFiltered = distVisits.filter((v) => {
      const wd = toIstDate(v.visited_at);
      return wd >= from && wd <= to;
    });

    for (const v of visitsFiltered) {
      ensureRegion(stateOfRetailer(v.retailer_id)).visits += 1;
    }
    for (const dv of distVisitsFiltered) {
      ensureRegion(stateOfDist(dv.distributor_id)).visits += 1;
    }

    const regions: RegionSummaryRow[] = Array.from(regionMap.values())
      .map(({ _team, ...rest }) => ({ ...rest, activeTeam: _team.size }))
      .sort(
        (a, b) =>
          b.secondarySales - a.secondarySales ||
          b.baSales - a.baSales ||
          b.primarySales - a.primarySales ||
          b.retailers - a.retailers,
      );

    // Office Staff Attendance & Work Report
    const officeStaff = (allProfiles ?? []).filter((p) =>
      (userRolesMap.get(p.id) ?? []).some((r) => OFFICE_ROLES.has(r)),
    );
    const officeIdSet = new Set(officeStaff.map((p) => p.id));

    const attByUser = new Map<string, typeof attendance>();
    for (const a of attendance) {
      if (!officeIdSet.has(a.user_id)) continue;
      const l = attByUser.get(a.user_id) ?? [];
      l.push(a);
      attByUser.set(a.user_id, l);
    }

    const tasksByUserDay = new Map<string, { total: number; done: number }>();
    const tasksByUser = new Map<string, { total: number; done: number }>();
    for (const t of officeTasks ?? []) {
      const k = `${t.assigned_to}|${t.task_date}`;
      const td = tasksByUserDay.get(k) ?? { total: 0, done: 0 };
      td.total += 1;
      if (t.status === "done") td.done += 1;
      tasksByUserDay.set(k, td);

      const tu = tasksByUser.get(t.assigned_to) ?? { total: 0, done: 0 };
      tu.total += 1;
      if (t.status === "done") tu.done += 1;
      tasksByUser.set(t.assigned_to, tu);
    }

    const reviewsByUserDay = new Map<string, { stars: number; note: string }>();
    const reviewsByUser = new Map<string, { sum: number; count: number }>();
    for (const rv of officeReviews ?? []) {
      reviewsByUserDay.set(`${rv.user_id}|${rv.work_date}`, {
        stars: Number(rv.stars ?? 0),
        note: rv.note ?? "",
      });
      const ru = reviewsByUser.get(rv.user_id) ?? { sum: 0, count: 0 };
      ru.sum += Number(rv.stars ?? 0);
      ru.count += 1;
      reviewsByUser.set(rv.user_id, ru);
    }

    const countByCreator = (rows: { created_by?: string | null }[] | null | undefined) => {
      const m = new Map<string, number>();
      for (const r of rows ?? []) {
        if (r.created_by && officeIdSet.has(r.created_by)) {
          m.set(r.created_by, (m.get(r.created_by) ?? 0) + 1);
        }
      }
      return m;
    };
    const infMap = countByCreator(influencers);
    const baAppMap = countByCreator(baAppts);
    const socMap = countByCreator(socialRows);
    const compMap = countByCreator(complianceRows);
    const barMap = countByCreator(barcodeRows);

    const visibleOfficeStaff = officeStaff.filter((p) => {
      const st = (empDetMap.get(p.id)?.status ?? "active").trim().toLowerCase();
      return st !== "inactive" || (attByUser.get(p.id)?.length ?? 0) > 0;
    });

    const dailyLogs: OfficeDailyLogRow[] = [];
    const employees: OfficeEmployeeScoreRow[] = [];
    let workingToday = 0;

    for (const p of visibleOfficeStaff) {
      const det = empDetMap.get(p.id);
      const isInactive = (det?.status ?? "active").trim().toLowerCase() === "inactive";
      const rs = userRolesMap.get(p.id) ?? [];
      const role = rs.includes("office_manager")
        ? "office_manager"
        : rs.includes("hr")
          ? "hr"
          : "office";
      const uAtt = attByUser.get(p.id) ?? [];
      let totalMins = 0;
      let lastNote = "";
      let lastPunchIn: string | null = null;

      for (const a of uAtt) {
        if (!lastPunchIn && a.punch_in) lastPunchIn = a.punch_in;
        if (!lastNote && a.checkout_note) lastNote = a.checkout_note;
        if (a.work_date === todayIst && a.punch_in && !a.punch_out) {
          workingToday += 1;
        }
        let mins = 0;
        let hoursLabel = "—";
        if (a.punch_in && a.punch_out) {
          mins = Math.max(0, Math.round((new Date(a.punch_out).getTime() - new Date(a.punch_in).getTime()) / 60_000));
          hoursLabel = `${Math.floor(mins / 60)}h ${mins % 60}m`;
          totalMins += mins;
        } else if (a.punch_in) {
          hoursLabel = a.work_date === todayIst ? "Working" : "Open Punch";
        }
        const tDay = tasksByUserDay.get(`${p.id}|${a.work_date}`) ?? { total: 0, done: 0 };
        const revDay = reviewsByUserDay.get(`${p.id}|${a.work_date}`);
        dailyLogs.push({
          userId: p.id,
          name: p.full_name || "Office Staff",
          role,
          designation: p.designation || "Office Staff",
          workDate: a.work_date,
          punchIn: a.punch_in,
          punchOut: a.punch_out,
          hoursLabel,
          status: a.punch_out ? "completed" : a.punch_in ? "working" : "absent_no_punch",
          checkoutNote: a.checkout_note ?? "",
          tasksDone: tDay.done,
          tasksTotal: tDay.total,
          ratingStars: revDay?.stars ?? null,
          ratingNote: revDay?.note ?? "",
          otherWorkCount:
            (infMap.get(p.id) ?? 0) +
            (baAppMap.get(p.id) ?? 0) +
            (socMap.get(p.id) ?? 0) +
            (compMap.get(p.id) ?? 0) +
            (barMap.get(p.id) ?? 0),
        });
      }

      const tu = tasksByUser.get(p.id) ?? { total: 0, done: 0 };
      const ru = reviewsByUser.get(p.id);
      employees.push({
        userId: p.id,
        name: p.full_name || "Office Staff",
        role,
        designation: p.designation || "Office Staff",
        isInactive,
        presentDays: uAtt.filter((a) => !!a.punch_in).length,
        totalMinutes: totalMins,
        tasksAssigned: tu.total,
        tasksDone: tu.done,
        avgStars: ru && ru.count > 0 ? Math.round((ru.sum / ru.count) * 10) / 10 : null,
        ratedDays: ru?.count ?? 0,
        influencerCount: infMap.get(p.id) ?? 0,
        baAppointmentCount: baAppMap.get(p.id) ?? 0,
        socialCount: socMap.get(p.id) ?? 0,
        complianceCount: compMap.get(p.id) ?? 0,
        barcodeCount: barMap.get(p.id) ?? 0,
        lastCheckoutNote: lastNote,
        lastPunchIn,
      });
    }

    dailyLogs.sort((a, b) => (a.workDate < b.workDate ? 1 : a.workDate > b.workDate ? -1 : a.name.localeCompare(b.name)));
    employees.sort((a, b) => b.presentDays - a.presentDays || a.name.localeCompare(b.name));

    return {
      from,
      to,
      allIndia: {
        totalDistributors: (distributors ?? []).length,
        totalCsas: (csas ?? []).length,
        totalRetailers: retailers.length,
        activeFieldTeam: activeFieldTeam.length,
        secondarySales,
        secondaryCount,
        primarySales,
        primaryCount,
        collections: collectionsTotal,
        baSales: baSalesTotal,
        distOutstanding: (distributors ?? []).reduce((s, d) => s + Number(d.outstanding ?? 0), 0),
        retailerOutstanding: retailers.reduce((s, r) => s + Number(r.outstanding ?? 0), 0),
        totalVisits: visitsFiltered.length + distVisitsFiltered.length,
        regions,
      },
      office: {
        totalStaff: visibleOfficeStaff.length,
        presentInRangeDays: dailyLogs.filter((l) => !!l.punchIn).length,
        workingToday,
        tasksAssigned: (officeTasks ?? []).length,
        tasksDone: (officeTasks ?? []).filter((t) => t.status === "done").length,
        dailyLogs,
        employees,
      },
    };
  });
