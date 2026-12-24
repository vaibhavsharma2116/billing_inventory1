import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { incentiveFor } from "@/lib/sfa";

const ALLOWED_ROLES = new Set([
  "bde",
  "ase",
  "asm",
  "manager",
  "business_manager",
  "super_admin",
]);

const PARTY_ROLES = new Set(["distributor", "csa", "depot"]);

async function fetchAll<T>(
  buildPage: (fromIdx: number, toIdx: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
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

function monthsBetween(fromIso: string, toIso: string): string[] {
  const out: string[] = [];
  const start = new Date(`${fromIso.slice(0, 7)}-01T00:00:00Z`);
  const end = new Date(`${toIso.slice(0, 7)}-01T00:00:00Z`);
  while (start <= end) {
    out.push(start.toISOString().slice(0, 10));
    start.setUTCMonth(start.getUTCMonth() + 1);
  }
  return out;
}

export type BaProductRow = {
  productId: string;
  productName: string;
  sku: string;
  category: string;
  qtySold: number;
  amount: number;
  currentStock: number;
  lastSaleDate: string | null;
};

export type BaDayLog = {
  saleDate: string;
  entries: number;
  qty: number;
  amount: number;
  items: { productName: string; qty: number; rate: number; amount: number }[];
};

export type BaScorecardRow = {
  baId: string;
  baName: string;
  phone: string;
  isInactive: boolean;
  linkSource: "Team + Outlet" | "Direct Team" | "Distributor Outlet";
  reportsToName: string;
  retailerId: string | null;
  outletName: string;
  city: string;
  distributorId: string | null;
  distributorName: string;
  monthlyTarget: number;
  dailyTarget: number;
  periodQty: number;
  periodAmount: number;
  monthAmount: number;
  achievementPct: number;
  dailyAchievementPct: number;
  incentiveAmount: number;
  incentiveLabel: string;
  presentDays: number;
  lastSaleDate: string | null;
  soldCount: number;
  stuckCount: number;
  stockQtyTotal: number;
  soldProducts: BaProductRow[];
  stuckProducts: BaProductRow[];
  dayLogs: BaDayLog[];
};

export type CatalogProductItem = {
  id: string;
  name: string;
  sku: string;
  category: string;
  mrp: number;
};

export type ProductMatrixRow = {
  productId: string;
  name: string;
  sku: string;
  category: string;
  mrp: number;
  basSoldCount: number;
  totalBas: number;
  totalQtySold: number;
  totalSalesAmount: number;
  totalCounterStock: number;
};

export type ScopedBaSalesReportData = {
  from: string;
  to: string;
  isSingleDay: boolean;
  monthStart: string;
  totalMappedBas: number;
  activeSellingBas: number;
  zeroSaleBas: number;
  totalPeriodQty: number;
  totalPeriodAmount: number;
  totalMonthAmount: number;
  totalMonthlyTarget: number;
  overallAchievementPct: number;
  totalIncentiveAmount: number;
  totalProducts: number;
  bas: BaScorecardRow[];
  productMatrix: ProductMatrixRow[];
  catalogProducts: CatalogProductItem[];
};

const inputSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const getScopedBaSalesReport = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => inputSchema.parse(d))
  .handler(async ({ data, context }): Promise<ScopedBaSalesReportData> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const from = data.from <= data.to ? data.from : data.to;
    const to = data.from <= data.to ? data.to : data.from;
    const isSingleDay = from === to;
    const targetMonthStart = `${to.slice(0, 7)}-01`;
    const queryFrom = from < targetMonthStart ? from : targetMonthStart;
    const todayIso = new Date().toISOString().slice(0, 10);

    const [
      { data: allRoles, error: rolesErr },
      { data: allProfiles, error: profErr },
      { data: allAssignments, error: asgErr },
      { data: empDetails, error: empErr },
      { data: distributors, error: distErr },
      retailers,
      { data: products, error: prodErr },
    ] = await Promise.all([
      supabaseAdmin.from("user_roles").select("user_id, role"),
      supabaseAdmin
        .from("profiles")
        .select("id, full_name, phone, designation, retailer_id, distributor_id, csa_id, reports_to"),
      supabaseAdmin.from("manager_assignments").select("manager_id, distributor_id, csa_id, member_id"),
      supabaseAdmin.from("employee_details").select("user_id, status, city"),
      supabaseAdmin.from("distributors").select("id, name"),
      fetchAll((a, b) =>
        supabaseAdmin.from("retailers").select("id, name, city, distributor_id").range(a, b),
      ),
      supabaseAdmin.from("products").select("id, name, sku, category, mrp").order("name"),
    ]);

    if (rolesErr) throw new Error(rolesErr.message);
    if (profErr) throw new Error(profErr.message);
    if (asgErr) throw new Error(asgErr.message);
    if (empErr) throw new Error(empErr.message);
    if (distErr) throw new Error(distErr.message);
    if (prodErr) throw new Error(prodErr.message);

    const rolesList = (allRoles ?? []) as { user_id: string; role: string }[];
    const userRolesMap = new Map<string, string[]>();
    for (const r of rolesList) {
      const list = userRolesMap.get(r.user_id) ?? [];
      list.push(r.role);
      userRolesMap.set(r.user_id, list);
    }

    const callerRoles = userRolesMap.get(context.userId) ?? [];
    if (!callerRoles.some((r) => ALLOWED_ROLES.has(r))) {
      throw new Error("Unauthorized: Manager/BDE access required");
    }

    const isSuperAdmin = callerRoles.includes("super_admin");
    const isPartyUser = (userId: string, designation?: string | null) => {
      const rList = userRolesMap.get(userId) ?? [];
      if (rList.some((r) => PARTY_ROLES.has(r))) return true;
      if (designation && PARTY_ROLES.has(designation.toLowerCase())) return true;
      return false;
    };

    const profileList = allProfiles ?? [];
    const profileMap = new Map(profileList.map((p) => [p.id, p]));
    const employeeProfiles = profileList.filter((p) => !isPartyUser(p.id, p.designation));

    // Downline via reports_to starting from the signed-in manager/BDE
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

    const scopedAssignments = (allAssignments ?? []).filter(
      (a) => !!a.manager_id && downline.has(a.manager_id),
    );
    const assignedMemberIds = new Set(
      scopedAssignments.map((a) => a.member_id).filter((id): id is string => Boolean(id)),
    );
    const distIds = new Set(
      scopedAssignments.map((a) => a.distributor_id).filter((id): id is string => Boolean(id)),
    );

    for (const p of profileList) {
      const inScope = downline.has(p.id) || (!!p.reports_to && downline.has(p.reports_to));
      if (inScope && p.distributor_id) {
        distIds.add(p.distributor_id);
      }
    }

    const retailerMap = new Map(retailers.map((r) => [r.id, r]));
    const distMap = new Map((distributors ?? []).map((d) => [d.id, d.name]));
    const empDetailMap = new Map((empDetails ?? []).map((e) => [e.user_id, e]));

    const mappedRetailerIds = new Set(
      retailers
        .filter((r) => !!r.distributor_id && distIds.has(r.distributor_id))
        .map((r) => r.id),
    );

    const hasExplicitScope =
      downline.size > 1 || assignedMemberIds.size > 0 || distIds.size > 0;

    // Strictly scoped BA candidates (never leak unmapped BAs to BDE/ASE/ASM/Manager)
    const candidateBas = employeeProfiles.filter((p) => {
      const isBa = (userRolesMap.get(p.id) ?? []).includes("ba");
      if (!isBa) return false;
      if (isSuperAdmin && !hasExplicitScope) return true;
      const inTeam = (p.id !== context.userId && downline.has(p.id)) || assignedMemberIds.has(p.id);
      const inOutlet = !!p.retailer_id && mappedRetailerIds.has(p.retailer_id);
      return inTeam || inOutlet;
    });

    const catalogProducts: CatalogProductItem[] = (products ?? []).map((pr) => ({
      id: pr.id,
      name: pr.name,
      sku: pr.sku,
      category: pr.category?.trim() || "Uncategorized",
      mrp: Number(pr.mrp ?? 0),
    }));
    const productMap = new Map(catalogProducts.map((pr) => [pr.id, pr]));

    if (candidateBas.length === 0) {
      return {
        from,
        to,
        isSingleDay,
        monthStart: targetMonthStart,
        totalMappedBas: 0,
        activeSellingBas: 0,
        zeroSaleBas: 0,
        totalPeriodQty: 0,
        totalPeriodAmount: 0,
        totalMonthAmount: 0,
        totalMonthlyTarget: 0,
        overallAchievementPct: 0,
        totalIncentiveAmount: 0,
        totalProducts: catalogProducts.length,
        bas: [],
        productMatrix: catalogProducts.map((pr) => ({
          productId: pr.id,
          name: pr.name,
          sku: pr.sku,
          category: pr.category,
          mrp: pr.mrp,
          basSoldCount: 0,
          totalBas: 0,
          totalQtySold: 0,
          totalSalesAmount: 0,
          totalCounterStock: 0,
        })),
        catalogProducts,
      };
    }

    const candidateBaIds = candidateBas.map((b) => b.id);
    const periodMonths = monthsBetween(from, to);
    if (!periodMonths.includes(targetMonthStart)) periodMonths.push(targetMonthStart);

    const [salesRows, stockRows, targetRes, attendanceRows] = await Promise.all([
      fetchAll((a, b) =>
        supabaseAdmin
          .from("ba_sales")
          .select("id, ba_id, retailer_id, product_id, sale_date, qty, rate, amount")
          .in("ba_id", candidateBaIds)
          .gte("sale_date", queryFrom)
          .lte("sale_date", to)
          .order("sale_date", { ascending: false })
          .range(a, b),
      ),
      fetchAll((a, b) =>
        supabaseAdmin
          .from("ba_stock")
          .select("ba_id, product_id, qty")
          .in("ba_id", candidateBaIds)
          .range(a, b),
      ),
      supabaseAdmin
        .from("targets")
        .select("user_id, period_month, target_amount, daily_target_amount")
        .in("user_id", candidateBaIds)
        .in("period_month", periodMonths),
      fetchAll((a, b) =>
        supabaseAdmin
          .from("attendance")
          .select("user_id, work_date, punch_in, punch_out")
          .in("user_id", candidateBaIds)
          .gte("work_date", from)
          .lte("work_date", to)
          .range(a, b),
      ),
    ]);

    if (targetRes.error) throw new Error(targetRes.error.message);

    // Filter final BA list: active BAs + inactive BAs only if they have sales in selected [from, to]
    const basWithPeriodSales = new Set(
      salesRows.filter((s) => s.sale_date >= from && s.sale_date <= to).map((s) => s.ba_id),
    );
    const activeBas = candidateBas.filter((p) => {
      const status = (empDetailMap.get(p.id)?.status ?? "active").trim().toLowerCase();
      return status !== "inactive" || basWithPeriodSales.has(p.id);
    });

    // Index stock by baId -> productId
    const stockByBa = new Map<string, Map<string, number>>();
    for (const s of stockRows) {
      let map = stockByBa.get(s.ba_id);
      if (!map) {
        map = new Map();
        stockByBa.set(s.ba_id, map);
      }
      map.set(s.product_id, (map.get(s.product_id) ?? 0) + Number(s.qty ?? 0));
    }

    // Index targets by baId
    const targetByBa = new Map<string, { monthly: number; daily: number }>();
    const targetRangeMonths = new Set(monthsBetween(from, to));
    for (const t of targetRes.data ?? []) {
      const cur = targetByBa.get(t.user_id) ?? { monthly: 0, daily: 0 };
      if (targetRangeMonths.has(t.period_month)) {
        cur.monthly += Number(t.target_amount ?? 0);
      }
      if (t.period_month === targetMonthStart || cur.daily === 0) {
        cur.daily = Number(t.daily_target_amount ?? cur.daily);
      }
      targetByBa.set(t.user_id, cur);
    }

    // Attendance distinct present days per BA in [from, to]
    const presentDaysByBa = new Map<string, Set<string>>();
    for (const a of attendanceRows) {
      if (a.punch_in && (a.punch_out || a.work_date === todayIso)) {
        let set = presentDaysByBa.get(a.user_id);
        if (!set) {
          set = new Set();
          presentDaysByBa.set(a.user_id, set);
        }
        set.add(a.work_date);
      }
    }

    // Split sales into selected period [from..to] and month-to-date [targetMonthStart..to]
    const periodSalesByBa = new Map<string, typeof salesRows>();
    const monthAmountByBa = new Map<string, number>();
    for (const s of salesRows) {
      if (s.sale_date >= from && s.sale_date <= to) {
        const list = periodSalesByBa.get(s.ba_id) ?? [];
        list.push(s);
        periodSalesByBa.set(s.ba_id, list);
      }
      if (s.sale_date >= targetMonthStart && s.sale_date <= to) {
        monthAmountByBa.set(s.ba_id, (monthAmountByBa.get(s.ba_id) ?? 0) + Number(s.amount ?? 0));
      }
    }

    // Cross-BA product matrix accumulation
    const prodAgg = new Map<
      string,
      { basSold: Set<string>; qtySold: number; salesAmount: number; counterStock: number }
    >();
    for (const pr of catalogProducts) {
      prodAgg.set(pr.id, { basSold: new Set(), qtySold: 0, salesAmount: 0, counterStock: 0 });
    }

    const baRows: BaScorecardRow[] = activeBas.map((ba) => {
      const emp = empDetailMap.get(ba.id);
      const isInactive = (emp?.status ?? "active").trim().toLowerCase() === "inactive";
      const inTeam = (ba.id !== context.userId && downline.has(ba.id)) || assignedMemberIds.has(ba.id);
      const inOutlet = !!ba.retailer_id && mappedRetailerIds.has(ba.retailer_id);
      const linkSource =
        inTeam && inOutlet ? "Team + Outlet" : inTeam ? "Direct Team" : "Distributor Outlet";

      const ret = ba.retailer_id ? retailerMap.get(ba.retailer_id) : undefined;
      const distId = ret?.distributor_id ?? ba.distributor_id ?? null;
      const distName = distId ? distMap.get(distId) ?? "—" : "—";
      const city = ret?.city?.trim() || emp?.city?.trim() || "—";
      const reportsToName = ba.reports_to ? profileMap.get(ba.reports_to)?.full_name || "—" : "—";

      const targ = targetByBa.get(ba.id) ?? { monthly: 0, daily: 0 };
      const baStockMap = stockByBa.get(ba.id) ?? new Map<string, number>();
      let stockQtyTotal = 0;
      for (const [pid, q] of baStockMap.entries()) {
        if (q > 0) {
          stockQtyTotal += q;
          const agg = prodAgg.get(pid);
          if (agg) agg.counterStock += q;
        }
      }

      const baPeriodSales = periodSalesByBa.get(ba.id) ?? [];
      let periodQty = 0;
      let periodAmount = 0;
      let lastSaleDate: string | null = null;

      const byProd = new Map<string, BaProductRow>();
      const byDay = new Map<string, BaDayLog>();

      for (const s of baPeriodSales) {
        const qty = Number(s.qty ?? 0);
        const amt = Number(s.amount ?? 0);
        const rate = Number(s.rate ?? 0);
        periodQty += qty;
        periodAmount += amt;
        if (!lastSaleDate || s.sale_date > lastSaleDate) lastSaleDate = s.sale_date;

        const pr = productMap.get(s.product_id);
        const existingProd = byProd.get(s.product_id) ?? {
          productId: s.product_id,
          productName: pr?.name ?? "Unknown Product",
          sku: pr?.sku ?? "—",
          category: pr?.category ?? "Uncategorized",
          qtySold: 0,
          amount: 0,
          currentStock: baStockMap.get(s.product_id) ?? 0,
          lastSaleDate: null,
        };
        existingProd.qtySold += qty;
        existingProd.amount += amt;
        if (!existingProd.lastSaleDate || s.sale_date > existingProd.lastSaleDate) {
          existingProd.lastSaleDate = s.sale_date;
        }
        byProd.set(s.product_id, existingProd);

        const agg = prodAgg.get(s.product_id);
        if (agg) {
          agg.basSold.add(ba.id);
          agg.qtySold += qty;
          agg.salesAmount += amt;
        }

        const dLog = byDay.get(s.sale_date) ?? {
          saleDate: s.sale_date,
          entries: 0,
          qty: 0,
          amount: 0,
          items: [],
        };
        dLog.entries += 1;
        dLog.qty += qty;
        dLog.amount += amt;
        dLog.items.push({
          productName: pr?.name ?? "Unknown Product",
          qty,
          rate,
          amount: amt,
        });
        byDay.set(s.sale_date, dLog);
      }

      const soldProducts = Array.from(byProd.values()).sort((a, b) => b.amount - a.amount);
      const soldIds = new Set(soldProducts.map((p) => p.productId));

      const stuckProducts: BaProductRow[] = [];
      for (const [pid, qty] of baStockMap.entries()) {
        if (qty > 0 && !soldIds.has(pid)) {
          const pr = productMap.get(pid);
          stuckProducts.push({
            productId: pid,
            productName: pr?.name ?? "Unknown Product",
            sku: pr?.sku ?? "—",
            category: pr?.category ?? "Uncategorized",
            qtySold: 0,
            amount: 0,
            currentStock: qty,
            lastSaleDate: null,
          });
        }
      }
      stuckProducts.sort((a, b) => b.currentStock - a.currentStock);

      const monthAmount = monthAmountByBa.get(ba.id) ?? 0;
      const incentiveBaseAmount = isSingleDay ? monthAmount : periodAmount;
      const inc = incentiveFor(incentiveBaseAmount, targ.monthly);
      const dailyPct = targ.daily > 0 ? Math.round(((periodAmount * 100) / targ.daily) * 10) / 10 : 0;

      return {
        baId: ba.id,
        baName: ba.full_name || "BA",
        phone: ba.phone || "",
        isInactive,
        linkSource,
        reportsToName,
        retailerId: ba.retailer_id ?? null,
        outletName: ret?.name ?? "No outlet mapped",
        city,
        distributorId: distId,
        distributorName: distName,
        monthlyTarget: targ.monthly,
        dailyTarget: targ.daily,
        periodQty,
        periodAmount,
        monthAmount,
        achievementPct: Math.round(inc.achievement * 10) / 10,
        dailyAchievementPct: dailyPct,
        incentiveAmount: inc.amount,
        incentiveLabel: inc.slab.hint,
        presentDays: presentDaysByBa.get(ba.id)?.size ?? 0,
        lastSaleDate,
        soldCount: soldProducts.length,
        stuckCount: stuckProducts.length,
        stockQtyTotal,
        soldProducts,
        stuckProducts,
        dayLogs: Array.from(byDay.values()).sort((a, b) => (a.saleDate < b.saleDate ? 1 : -1)),
      };
    });

    baRows.sort((a, b) => b.periodAmount - a.periodAmount || a.baName.localeCompare(b.baName));

    const totalMappedBas = baRows.length;
    const activeSellingBas = baRows.filter((b) => b.periodAmount > 0).length;
    const zeroSaleBas = totalMappedBas - activeSellingBas;
    const totalPeriodQty = baRows.reduce((s, b) => s + b.periodQty, 0);
    const totalPeriodAmount = baRows.reduce((s, b) => s + b.periodAmount, 0);
    const totalMonthAmount = baRows.reduce((s, b) => s + b.monthAmount, 0);
    const totalMonthlyTarget = baRows.reduce((s, b) => s + b.monthlyTarget, 0);
    const totalIncentiveAmount = baRows.reduce((s, b) => s + b.incentiveAmount, 0);
    const achBase = isSingleDay ? totalMonthAmount : totalPeriodAmount;
    const overallAchievementPct =
      totalMonthlyTarget > 0 ? Math.round(((achBase * 100) / totalMonthlyTarget) * 10) / 10 : 0;

    const productMatrix: ProductMatrixRow[] = catalogProducts
      .map((pr) => {
        const agg = prodAgg.get(pr.id)!;
        return {
          productId: pr.id,
          name: pr.name,
          sku: pr.sku,
          category: pr.category,
          mrp: pr.mrp,
          basSoldCount: agg.basSold.size,
          totalBas: totalMappedBas,
          totalQtySold: agg.qtySold,
          totalSalesAmount: agg.salesAmount,
          totalCounterStock: agg.counterStock,
        };
      })
      .sort(
        (a, b) =>
          b.totalSalesAmount - a.totalSalesAmount ||
          b.totalQtySold - a.totalQtySold ||
          b.totalCounterStock - a.totalCounterStock ||
          a.name.localeCompare(b.name),
      );

    return {
      from,
      to,
      isSingleDay,
      monthStart: targetMonthStart,
      totalMappedBas,
      activeSellingBas,
      zeroSaleBas,
      totalPeriodQty,
      totalPeriodAmount,
      totalMonthAmount,
      totalMonthlyTarget,
      overallAchievementPct,
      totalIncentiveAmount,
      totalProducts: catalogProducts.length,
      bas: baRows,
      productMatrix,
      catalogProducts,
    };
  });
