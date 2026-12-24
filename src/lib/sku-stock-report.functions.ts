import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  extractShadeNumber,
  normalizeCategory,
  resolveStateLabel,
  toIstDateStr,
  zoneFromLocation,
} from "@/lib/sku-utils";

const ALLOWED_ROLES = new Set([
  "super_admin",
  "business_manager",
  "manager",
  "asm",
  "ase",
  "bde",
  "office_manager",
]);

const ALL_INDIA_ROLES = new Set(["super_admin", "business_manager"]);
const PARTY_ROLES = new Set(["distributor", "csa", "depot"]);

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

export type SkuCatalogMeta = {
  id: string;
  sku: string;
  name: string;
  category: string;
  mrp: number;
  ptr: number;
  pts: number;
  csaRate: number;
  packingSize: string;
  barcode: string;
  shadeName: string;
  shadeNumber: string;
};

export type SkuContributionRow = SkuCatalogMeta & {
  baQty: number;
  baMrpValue: number;
  baActualValue: number;
  secondaryQty: number;
  secondaryMrpValue: number;
  secondaryActualValue: number;
  primaryQty: number;
  primaryMrpValue: number;
  primaryActualValue: number;
  totalQty: number;
  totalMrpValue: number;
  totalActualValue: number;
  contributionPct: number;
  activeStoresCount: number;
};

export type CategoryLevelRow = {
  category: string;
  zone?: string;
  state?: string;
  entityId?: string;
  entityName?: string;
  skuCount: number;
  baQty: number;
  baMrpValue: number;
  baActualValue: number;
  orderQty: number;
  orderMrpValue: number;
  orderActualValue: number;
  totalQty: number;
  totalMrpValue: number;
  sharePct: number;
};

export type StorePartyEntityRow = {
  id: string;
  kind: "store" | "distributor" | "csa" | "depot";
  subType: string;
  name: string;
  city: string;
  state: string;
  zone: string;
  distributorId: string | null;
  distributorName: string;
  baQty: number;
  baMrpValue: number;
  baActualValue: number;
  orderQty: number;
  orderMrpValue: number;
  orderActualValue: number;
  closingStockQty: number;
  closingStockMrp: number;
};

export type StockMovementSkuRow = SkuCatalogMeta & {
  openingQty: number;
  openingMrp: number;
  purchaseQty: number;
  purchaseMrp: number;
  salesQty: number;
  salesMrp: number;
  closingQty: number;
  closingMrp: number;
  salesContributionPct: number;
};

export type StoreSkuMovementRow = StockMovementSkuRow & {
  entityId: string;
  entityName: string;
  entityKind: "store" | "distributor" | "csa" | "depot";
  city: string;
  state: string;
  zone: string;
};

export type SaleSkuDateWiseRow = {
  saleDate: string;
  saleId: string;
  source: "BA Counter" | "Secondary Order";
  empZone: string;
  empState: string;
  empCity: string;
  empId: string;
  empName: string;
  empMobile: string;
  empDesignation: string;
  headEmpId: string;
  headName: string;
  headDesignation: string;
  clientZone: string;
  clientState: string;
  clientCity: string;
  clientId: string;
  entityId?: string | undefined;
  clientName: string;
  clientType: string;
  subType: string;
  distributorId: string;
  distributorEntityId?: string | undefined;
  distributorName: string;
  distributorType: string;
  category: string;
  uniqueCode: string;
  productName: string;
  productId: string;
  variantName: string;
  shadeName: string;
  shadeNumber: string;
  barcode: string;
  productMrp: number;
  saleQty: number;
  saleAmount: number;
  mrpSaleAmount: number;
};

export type SkuStockReportData = {
  from: string;
  to: string;
  isAllIndia: boolean;
  hasPartyLedgerTable: boolean;
  summary: {
    totalSkus: number;
    activeSellingSkus: number;
    totalStoresCount: number;
    totalPartiesCount: number;
    baQty: number;
    baMrpSales: number;
    baActualSales: number;
    secondaryQty: number;
    secondaryMrpSales: number;
    secondaryActualSales: number;
    primaryQty: number;
    primaryMrpSales: number;
    combinedQty: number;
    combinedMrpSales: number;
    baOpeningQty: number;
    baOpeningMrp: number;
    baPurchaseQty: number;
    baPurchaseMrp: number;
    baClosingQty: number;
    baClosingMrp: number;
    partyOpeningQty: number;
    partyOpeningMrp: number;
    partyPurchaseQty: number;
    partyPurchaseMrp: number;
    partySalesQty: number;
    partySalesMrp: number;
    partyClosingQty: number;
    partyClosingMrp: number;
  };
  categories: string[];
  zones: string[];
  entities: StorePartyEntityRow[];
  skuPerformance: SkuContributionRow[];
  categoryCompany: CategoryLevelRow[];
  categoryByZone: CategoryLevelRow[];
  categoryByEntity: CategoryLevelRow[];
  baConsolidatedMovement: StockMovementSkuRow[];
  partyConsolidatedMovement: StockMovementSkuRow[];
  entitySkuMovements: StoreSkuMovementRow[];
  saleSkuDateWise: SaleSkuDateWiseRow[];
};

const inputSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

function shortCode(id: string | null | undefined): string {
  if (!id) return "";
  return id.slice(0, 8).toUpperCase();
}

export const getSkuStockReport = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => inputSchema.parse(d))
  .handler(async ({ data, context }): Promise<SkuStockReportData> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const from = data.from <= data.to ? data.from : data.to;
    const to = data.from <= data.to ? data.to : data.from;
    const fromUtc = new Date(new Date(`${from}T00:00:00+05:30`).getTime() - 60_000).toISOString();
    const toUtc = new Date(new Date(`${to}T23:59:59+05:30`).getTime() + 60_000).toISOString();

    type RawProduct = {
      id: string;
      sku: string;
      name: string;
      category: string | null;
      mrp: number;
      ptr: number;
      pts: number;
      csa_rate: number;
      packing_size: string | null;
      barcode?: string | null;
      shade_name?: string | null;
      shade_number?: string | null;
    };

    const loadProducts = async (): Promise<RawProduct[]> => {
      const ext = await supabaseAdmin
        .from("products")
        .select("id, sku, name, category, mrp, ptr, pts, csa_rate, packing_size, barcode, shade_name, shade_number")
        .order("name");
      if (!ext.error) return (ext.data ?? []) as unknown as RawProduct[];
      const base = await supabaseAdmin
        .from("products")
        .select("id, sku, name, category, mrp, ptr, pts, csa_rate, packing_size")
        .order("name");
      if (base.error) throw new Error(base.error.message);
      return (base.data ?? []) as RawProduct[];
    };

    type InvMoveRow = {
      id: string;
      entity_type: "distributor" | "csa" | "depot";
      entity_id: string;
      product_id: string;
      kind: string;
      qty: number;
      created_at: string;
    };

    type UntypedInvClient = {
      from: (table: string) => {
        select: (cols: string) => {
          range: (a: number, b: number) => PromiseLike<{ data: InvMoveRow[] | null; error: { message: string } | null }>;
        };
      };
    };

    const loadOptionalInventoryMoves = async () => {
      try {
        const res = await fetchAll<InvMoveRow>((a, b) =>
          (supabaseAdmin as unknown as UntypedInvClient)
            .from("inventory_moves")
            .select("id, entity_type, entity_id, product_id, kind, qty, created_at")
            .range(a, b),
        );
        return { rows: res, ready: true };
      } catch {
        return { rows: [], ready: false };
      }
    };

    const [
      rawProducts,
      { data: allRoles, error: rErr },
      { data: allProfiles, error: pErr },
      { data: empDetails, error: eErr },
      { data: allAssignments, error: aErr },
      { data: distributors, error: dErr },
      { data: csas, error: cErr },
      { data: depots, error: depErr },
      retailers,
      baSalesAll,
      baStockAll,
      baStockMovesAll,
      ordersAll,
      orderItemsAll,
      distStockAll,
      csaStockAll,
      depotStockAll,
      invMovesRes,
    ] = await Promise.all([
      loadProducts(),
      supabaseAdmin.from("user_roles").select("user_id, role"),
      supabaseAdmin
        .from("profiles")
        .select("id, full_name, phone, designation, employee_code, retailer_id, distributor_id, csa_id, depot_id, reports_to"),
      supabaseAdmin.from("employee_details").select("user_id, status, city, state"),
      supabaseAdmin.from("manager_assignments").select("manager_id, distributor_id, csa_id, member_id"),
      supabaseAdmin.from("distributors").select("id, name, city, state, csa_id"),
      supabaseAdmin.from("csas").select("id, name, city, state, depot_id"),
      supabaseAdmin.from("depots").select("id, name, city, state"),
      fetchAll((a, b) =>
        supabaseAdmin
          .from("retailers")
          .select("id, name, city, state, retailer_type, distributor_id")
          .range(a, b),
      ),
      fetchAll((a, b) =>
        supabaseAdmin
          .from("ba_sales")
          .select("id, ba_id, retailer_id, product_id, sale_date, qty, rate, amount")
          .gte("sale_date", from)
          .lte("sale_date", to)
          .order("sale_date", { ascending: false })
          .range(a, b),
      ),
      fetchAll((a, b) =>
        supabaseAdmin.from("ba_stock").select("ba_id, retailer_id, product_id, qty").range(a, b),
      ),
      fetchAll((a, b) =>
        supabaseAdmin
          .from("ba_stock_moves")
          .select("id, ba_id, retailer_id, product_id, kind, qty, created_at")
          .order("created_at", { ascending: true })
          .range(a, b),
      ),
      fetchAll((a, b) =>
        supabaseAdmin
          .from("orders")
          .select("id, order_no, kind, status, created_at, distributor_id, csa_id, retailer_id, salesman_id, depot_id")
          .gte("created_at", fromUtc)
          .lte("created_at", toUtc)
          .range(a, b),
      ),
      fetchAll((a, b) =>
        supabaseAdmin
          .from("order_items")
          .select("order_id, product_id, qty, free_qty, rate, amount")
          .range(a, b),
      ),
      fetchAll((a, b) =>
        supabaseAdmin
          .from("distributor_stock")
          .select("distributor_id, product_id, physical_qty, reserved_qty")
          .range(a, b),
      ),
      fetchAll((a, b) =>
        supabaseAdmin
          .from("csa_stock")
          .select("csa_id, product_id, physical_qty, reserved_qty")
          .range(a, b),
      ),
      fetchAll((a, b) =>
        supabaseAdmin
          .from("depot_stock")
          .select("depot_id, product_id, physical_qty, reserved_qty")
          .range(a, b),
      ),
      loadOptionalInventoryMoves(),
    ]);

    if (rErr) throw new Error(rErr.message);
    if (pErr) throw new Error(pErr.message);
    if (eErr) throw new Error(eErr.message);
    if (aErr) throw new Error(aErr.message);
    if (dErr) throw new Error(dErr.message);
    if (cErr) throw new Error(cErr.message);
    if (depErr) throw new Error(depErr.message);

    // Role & Hierarchy maps
    const rolePriority = (r: string) => {
      if (r === "super_admin") return 100;
      if (r === "business_manager") return 95;
      if (r === "manager") return 90;
      if (r === "asm") return 80;
      if (r === "ase") return 70;
      if (r === "bde") return 60;
      if (r === "office_manager") return 55;
      if (r === "ba") return 40;
      if (r === "salesman") return 30;
      return 10;
    };

    const userRolesMap = new Map<string, string[]>();
    const primaryRoleMap = new Map<string, string>();
    for (const r of [...(allRoles ?? [])].sort((a, b) => rolePriority(a.role) - rolePriority(b.role))) {
      const l = userRolesMap.get(r.user_id) ?? [];
      l.push(r.role);
      userRolesMap.set(r.user_id, l);
      primaryRoleMap.set(r.user_id, r.role);
    }

    const callerRoles = userRolesMap.get(context.userId) ?? [];
    if (!callerRoles.some((r) => ALLOWED_ROLES.has(r))) {
      throw new Error("Unauthorized: Management access required");
    }

    const isAllIndia = callerRoles.some((r) => ALL_INDIA_ROLES.has(r));
    const profileList = allProfiles ?? [];
    const profileMap = new Map(profileList.map((p) => [p.id, p]));
    const empDetMap = new Map((empDetails ?? []).map((e) => [e.user_id, e]));

    const employeeProfiles = profileList.filter((p) => {
      const rs = userRolesMap.get(p.id) ?? [];
      if (rs.some((r) => PARTY_ROLES.has(r))) return false;
      if (p.designation && PARTY_ROLES.has(p.designation.toLowerCase())) return false;
      return true;
    });

    // Strict Scope calculation
    const scopedEmployeeIds = new Set<string>();
    const scopedDistIds = new Set<string>();
    const scopedCsaIds = new Set<string>();
    const scopedDepotIds = new Set<string>();

    if (isAllIndia) {
      for (const p of employeeProfiles) scopedEmployeeIds.add(p.id);
      for (const d of distributors ?? []) scopedDistIds.add(d.id);
      for (const c of csas ?? []) scopedCsaIds.add(c.id);
      for (const dp of depots ?? []) scopedDepotIds.add(dp.id);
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
      for (const id of downline) scopedEmployeeIds.add(id);
      const asgs = (allAssignments ?? []).filter((a) => !!a.manager_id && downline.has(a.manager_id));
      for (const a of asgs) {
        if (a.member_id) scopedEmployeeIds.add(a.member_id);
        if (a.distributor_id) scopedDistIds.add(a.distributor_id);
        if (a.csa_id) scopedCsaIds.add(a.csa_id);
      }
      for (const p of profileList) {
        if (downline.has(p.id) || (!!p.reports_to && downline.has(p.reports_to))) {
          if (p.distributor_id) scopedDistIds.add(p.distributor_id);
          if (p.csa_id) scopedCsaIds.add(p.csa_id);
          if (p.depot_id) scopedDepotIds.add(p.depot_id);
        }
      }
      for (const c of csas ?? []) {
        if (scopedCsaIds.has(c.id) && c.depot_id) scopedDepotIds.add(c.depot_id);
      }
    }

    const distMap = new Map((distributors ?? []).map((d) => [d.id, d]));
    const csaMap = new Map((csas ?? []).map((c) => [c.id, c]));
    const depotMap = new Map((depots ?? []).map((dp) => [dp.id, dp]));
    const retailerMap = new Map(retailers.map((r) => [r.id, r]));

    // Scoped Retailers: mapped to scoped distributor OR assigned to scoped BA
    const scopedBaRetailerIds = new Set(
      employeeProfiles
        .filter((p) => scopedEmployeeIds.has(p.id) && p.retailer_id)
        .map((p) => p.retailer_id!),
    );
    const scopedRetailerIds = new Set<string>();
    for (const r of retailers) {
      if (
        isAllIndia ||
        (!!r.distributor_id && scopedDistIds.has(r.distributor_id)) ||
        scopedBaRetailerIds.has(r.id)
      ) {
        scopedRetailerIds.add(r.id);
      }
    }

    // SKU Catalog Meta
    const catalog: SkuCatalogMeta[] = rawProducts.map((p) => {
      const ext = p as { barcode?: string | null; shade_name?: string | null; shade_number?: string | null };
      return {
        id: p.id,
        sku: p.sku,
        name: p.name,
        category: normalizeCategory(p.category),
        mrp: Number(p.mrp ?? 0),
        ptr: Number(p.ptr ?? 0),
        pts: Number(p.pts ?? 0),
        csaRate: Number(p.csa_rate ?? 0),
        packingSize: p.packing_size ?? "",
        barcode: ext.barcode?.trim() || "",
        shadeName: ext.shade_name?.trim() || "",
        shadeNumber: ext.shade_number?.trim() || extractShadeNumber(p.name, p.sku),
      };
    });
    const skuMap = new Map(catalog.map((s) => [s.id, s]));

    // Resolve Store ID for BA records cleanly (prefer retailer_id so store-level stays unified even when BA changes)
    const baStoreId = (baId: string, retailerId: string | null | undefined): string => {
      if (retailerId && retailerMap.has(retailerId)) return retailerId;
      const prof = profileMap.get(baId);
      if (prof?.retailer_id && retailerMap.has(prof.retailer_id)) return prof.retailer_id;
      return `ba-${baId}`;
    };

    const inScopeBaRecord = (baId: string, retailerId: string | null | undefined): boolean => {
      if (isAllIndia) return true;
      if (scopedEmployeeIds.has(baId)) return true;
      const storeId = baStoreId(baId, retailerId);
      return scopedRetailerIds.has(storeId);
    };

    // Entity metadata resolver
    const entityMap = new Map<string, StorePartyEntityRow>();
    const ensureStoreEntity = (storeId: string): StorePartyEntityRow => {
      let ent = entityMap.get(storeId);
      if (ent) return ent;
      const ret = retailerMap.get(storeId);
      const dist = ret?.distributor_id ? distMap.get(ret.distributor_id) : undefined;
      const city = ret?.city?.trim() || dist?.city?.trim() || "—";
      const state = resolveStateLabel(ret?.state ?? dist?.state, city);
      const zone = zoneFromLocation(state, city);
      const rType = (ret?.retailer_type ?? "retailer").toUpperCase();
      ent = {
        id: storeId,
        kind: "store",
        subType: rType,
        name: ret?.name ?? "BA Store",
        city,
        state,
        zone,
        distributorId: ret?.distributor_id ?? null,
        distributorName: dist?.name ?? "—",
        baQty: 0,
        baMrpValue: 0,
        baActualValue: 0,
        orderQty: 0,
        orderMrpValue: 0,
        orderActualValue: 0,
        closingStockQty: 0,
        closingStockMrp: 0,
      };
      entityMap.set(storeId, ent);
      return ent;
    };

    for (const rid of scopedRetailerIds) {
      ensureStoreEntity(rid);
    }
    for (const did of scopedDistIds) {
      const d = distMap.get(did);
      if (!d) continue;
      const city = d.city?.trim() || "—";
      const state = resolveStateLabel(d.state, city);
      entityMap.set(`dist:${did}`, {
        id: did,
        kind: "distributor",
        subType: "Distributor",
        name: d.name,
        city,
        state,
        zone: zoneFromLocation(state, city),
        distributorId: did,
        distributorName: d.name,
        baQty: 0,
        baMrpValue: 0,
        baActualValue: 0,
        orderQty: 0,
        orderMrpValue: 0,
        orderActualValue: 0,
        closingStockQty: 0,
        closingStockMrp: 0,
      });
    }
    for (const cid of scopedCsaIds) {
      const c = csaMap.get(cid);
      if (!c) continue;
      const city = c.city?.trim() || "—";
      const state = resolveStateLabel(c.state, city);
      entityMap.set(`csa:${cid}`, {
        id: cid,
        kind: "csa",
        subType: "CSA",
        name: c.name,
        city,
        state,
        zone: zoneFromLocation(state, city),
        distributorId: null,
        distributorName: "—",
        baQty: 0,
        baMrpValue: 0,
        baActualValue: 0,
        orderQty: 0,
        orderMrpValue: 0,
        orderActualValue: 0,
        closingStockQty: 0,
        closingStockMrp: 0,
      });
    }
    for (const dpid of scopedDepotIds) {
      const dp = depotMap.get(dpid);
      if (!dp) continue;
      const city = dp.city?.trim() || "—";
      const state = resolveStateLabel(dp.state, city);
      entityMap.set(`depot:${dpid}`, {
        id: dpid,
        kind: "depot",
        subType: "Master Depot",
        name: dp.name,
        city,
        state,
        zone: zoneFromLocation(state, city),
        distributorId: null,
        distributorName: "—",
        baQty: 0,
        baMrpValue: 0,
        baActualValue: 0,
        orderQty: 0,
        orderMrpValue: 0,
        orderActualValue: 0,
        closingStockQty: 0,
        closingStockMrp: 0,
      });
    }

    // SKU Aggregation
    const skuPerfMap = new Map<string, SkuContributionRow & { _stores: Set<string> }>();
    for (const sk of catalog) {
      skuPerfMap.set(sk.id, {
        ...sk,
        baQty: 0,
        baMrpValue: 0,
        baActualValue: 0,
        secondaryQty: 0,
        secondaryMrpValue: 0,
        secondaryActualValue: 0,
        primaryQty: 0,
        primaryMrpValue: 0,
        primaryActualValue: 0,
        totalQty: 0,
        totalMrpValue: 0,
        totalActualValue: 0,
        contributionPct: 0,
        activeStoresCount: 0,
        _stores: new Set<string>(),
      });
    }

    // Category Multi-Level Accumulators
    const catCompanyMap = new Map<string, CategoryLevelRow & { _skus: Set<string> }>();
    const catZoneMap = new Map<string, CategoryLevelRow & { _skus: Set<string> }>();
    const catEntityMap = new Map<string, CategoryLevelRow & { _skus: Set<string> }>();

    const bumpCat = (
      map: Map<string, CategoryLevelRow & { _skus: Set<string> }>,
      key: string,
      seed: Omit<CategoryLevelRow, "skuCount" | "baQty" | "baMrpValue" | "baActualValue" | "orderQty" | "orderMrpValue" | "orderActualValue" | "totalQty" | "totalMrpValue" | "sharePct">,
      productId: string,
      patch: { baQty?: number; baMrp?: number; baAct?: number; ordQty?: number; ordMrp?: number; ordAct?: number },
    ) => {
      let row = map.get(key);
      if (!row) {
        row = {
          ...seed,
          skuCount: 0,
          baQty: 0,
          baMrpValue: 0,
          baActualValue: 0,
          orderQty: 0,
          orderMrpValue: 0,
          orderActualValue: 0,
          totalQty: 0,
          totalMrpValue: 0,
          sharePct: 0,
          _skus: new Set<string>(),
        };
        map.set(key, row);
      }
      row._skus.add(productId);
      row.baQty += patch.baQty ?? 0;
      row.baMrpValue += patch.baMrp ?? 0;
      row.baActualValue += patch.baAct ?? 0;
      row.orderQty += patch.ordQty ?? 0;
      row.orderMrpValue += patch.ordMrp ?? 0;
      row.orderActualValue += patch.ordAct ?? 0;
      row.totalQty = row.baQty + row.orderQty;
      row.totalMrpValue = row.baMrpValue + row.orderMrpValue;
    };

    const saleSkuDateWise: SaleSkuDateWiseRow[] = [];

    const resolveEmpGeo = (userId: string | null | undefined, fallbackEnt?: StorePartyEntityRow) => {
      const p = userId ? profileMap.get(userId) : undefined;
      const det = userId ? empDetMap.get(userId) : undefined;
      const city = det?.city?.trim() || fallbackEnt?.city || "—";
      const state = resolveStateLabel(det?.state ?? fallbackEnt?.state, city);
      const zone = zoneFromLocation(state, city);
      const head = p?.reports_to ? profileMap.get(p.reports_to) : undefined;
      return {
        empZone: zone,
        empState: state,
        empCity: city,
        empId: p?.employee_code?.trim() || shortCode(userId),
        empName: p?.full_name || "Employee",
        empMobile: p?.phone || "",
        empDesignation:
          p?.designation?.trim() ||
          (userId ? primaryRoleMap.get(userId)?.toUpperCase() || "STAFF" : "—"),
        headEmpId: head?.employee_code?.trim() || shortCode(head?.id),
        headName: head?.full_name || "—",
        headDesignation:
          head?.designation?.trim() ||
          (head ? primaryRoleMap.get(head.id)?.toUpperCase() || "MANAGER" : "—"),
      };
    };

    // 1. Process BA Counter Sales (`ba_sales`)
    for (const s of baSalesAll) {
      if (!inScopeBaRecord(s.ba_id, s.retailer_id)) continue;
      const sku = skuMap.get(s.product_id);
      if (!sku) continue;
      const storeId = baStoreId(s.ba_id, s.retailer_id);
      const ent = ensureStoreEntity(storeId);

      const qty = Number(s.qty ?? 0);
      const act = Number(s.amount ?? 0);
      const mrpVal = qty * sku.mrp;

      ent.baQty += qty;
      ent.baActualValue += act;
      ent.baMrpValue += mrpVal;

      const sp = skuPerfMap.get(sku.id);
      if (sp) {
        sp.baQty += qty;
        sp.baActualValue += act;
        sp.baMrpValue += mrpVal;
        sp._stores.add(storeId);
      }

      const patch = { baQty: qty, baMrp: mrpVal, baAct: act };
      bumpCat(catCompanyMap, sku.category, { category: sku.category }, sku.id, patch);
      bumpCat(
        catZoneMap,
        `${ent.zone}|${sku.category}`,
        { category: sku.category, zone: ent.zone },
        sku.id,
        patch,
      );
      bumpCat(
        catEntityMap,
        `${storeId}|${sku.category}`,
        { category: sku.category, zone: ent.zone, state: ent.state, entityId: storeId, entityName: ent.name },
        sku.id,
        patch,
      );

      const eg = resolveEmpGeo(s.ba_id, ent);
      saleSkuDateWise.push({
        saleDate: s.sale_date,
        saleId: shortCode(s.id),
        source: "BA Counter",
        ...eg,
        clientZone: ent.zone,
        clientState: ent.state,
        clientCity: ent.city,
        clientId: shortCode(ent.id),
        entityId: ent.id,
        clientName: ent.name,
        clientType: "Retailer",
        subType: ent.subType,
        distributorId: shortCode(ent.distributorId),
        distributorEntityId: ent.distributorId ? `dist:${ent.distributorId}` : "",
        distributorName: ent.distributorName,
        distributorType: ent.distributorId ? "Distributor" : "—",
        category: sku.category,
        uniqueCode: sku.sku,
        productName: sku.name,
        productId: shortCode(sku.id),
        variantName: sku.shadeName ? `${sku.name} (${sku.shadeName})` : sku.name,
        shadeName: sku.shadeName,
        shadeNumber: sku.shadeNumber,
        barcode: sku.barcode,
        productMrp: sku.mrp,
        saleQty: qty,
        saleAmount: act,
        mrpSaleAmount: mrpVal,
      });
    }

    // 2. Process Trade Orders (`orders` + `order_items`)
    const itemsByOrder = new Map<string, typeof orderItemsAll>();
    for (const it of orderItemsAll) {
      const l = itemsByOrder.get(it.order_id) ?? [];
      l.push(it);
      itemsByOrder.set(it.order_id, l);
    }

    const validOrders = ordersAll.filter((o) => {
      if (o.status === "rejected") return false;
      const wd = toIstDateStr(o.created_at);
      if (wd < from || wd > to) return false;
      if (isAllIndia) return true;
      return (
        (o.salesman_id && scopedEmployeeIds.has(o.salesman_id)) ||
        (o.retailer_id && scopedRetailerIds.has(o.retailer_id)) ||
        (o.distributor_id && scopedDistIds.has(o.distributor_id)) ||
        (o.csa_id && scopedCsaIds.has(o.csa_id)) ||
        (o.depot_id && scopedDepotIds.has(o.depot_id))
      );
    });

    for (const o of validOrders) {
      const items = itemsByOrder.get(o.id) ?? [];
      if (!items.length) continue;
      const wd = toIstDateStr(o.created_at);
      const isSecondary = o.kind === "secondary";
      const isPrimary = o.kind === "primary";

      for (const it of items) {
        const sku = skuMap.get(it.product_id);
        if (!sku) continue;
        const qty = Number(it.qty ?? 0) + Number(it.free_qty ?? 0);
        if (qty <= 0) continue;
        const act = Number(it.amount ?? 0);
        const mrpVal = qty * sku.mrp;

        const sp = skuPerfMap.get(sku.id);
        if (sp) {
          if (isSecondary) {
            sp.secondaryQty += qty;
            sp.secondaryActualValue += act;
            sp.secondaryMrpValue += mrpVal;
            if (o.retailer_id) sp._stores.add(o.retailer_id);
          } else if (isPrimary) {
            sp.primaryQty += qty;
            sp.primaryActualValue += act;
            sp.primaryMrpValue += mrpVal;
          }
        }

        if (isSecondary) {
          const ent = o.retailer_id
            ? ensureStoreEntity(o.retailer_id)
            : o.distributor_id
              ? entityMap.get(`dist:${o.distributor_id}`)
              : undefined;
          if (ent) {
            ent.orderQty += qty;
            ent.orderActualValue += act;
            ent.orderMrpValue += mrpVal;
            const patch = { ordQty: qty, ordMrp: mrpVal, ordAct: act };
            bumpCat(catCompanyMap, sku.category, { category: sku.category }, sku.id, patch);
            bumpCat(catZoneMap, `${ent.zone}|${sku.category}`, { category: sku.category, zone: ent.zone }, sku.id, patch);
            bumpCat(
              catEntityMap,
              `${ent.id}|${sku.category}`,
              { category: sku.category, zone: ent.zone, state: ent.state, entityId: ent.id, entityName: ent.name },
              sku.id,
              patch,
            );

            const eg = resolveEmpGeo(o.salesman_id, ent);
            saleSkuDateWise.push({
              saleDate: wd,
              saleId: o.order_no || shortCode(o.id),
              source: "Secondary Order",
              ...eg,
              clientZone: ent.zone,
              clientState: ent.state,
              clientCity: ent.city,
              clientId: shortCode(ent.id),
              entityId: ent.id,
              clientName: ent.name,
              clientType: ent.kind === "store" ? "Retailer" : ent.subType,
              subType: ent.subType,
              distributorId: shortCode(ent.distributorId),
              distributorEntityId: ent.distributorId
                ? `dist:${ent.distributorId}`
                : ent.kind === "distributor"
                  ? ent.id
                  : "",
              distributorName: ent.distributorName,
              distributorType: "Distributor",
              category: sku.category,
              uniqueCode: sku.sku,
              productName: sku.name,
              productId: shortCode(sku.id),
              variantName: sku.shadeName ? `${sku.name} (${sku.shadeName})` : sku.name,
              shadeName: sku.shadeName,
              shadeNumber: sku.shadeNumber,
              barcode: sku.barcode,
              productMrp: sku.mrp,
              saleQty: qty,
              saleAmount: act,
              mrpSaleAmount: mrpVal,
            });
          }
        }
      }
    }

    // 3. Stock Movement Calculation — Store / BA Counters (Opening + Purchase - Sales = Closing)
    // Live closing stock map keyed by `${storeId}|${productId}`
    const liveBaStockMap = new Map<string, number>();
    for (const bs of baStockAll) {
      if (!inScopeBaRecord(bs.ba_id, bs.retailer_id)) continue;
      const storeId = baStoreId(bs.ba_id, bs.retailer_id);
      ensureStoreEntity(storeId);
      const k = `${storeId}|${bs.product_id}`;
      liveBaStockMap.set(k, (liveBaStockMap.get(k) ?? 0) + Number(bs.qty ?? 0));
    }

    const baMovBucket = new Map<
      string,
      {
        postToNet: number;
        inPeriodNet: number;
        inPeriodOpening: number;
        inPeriodPurchase: number;
        inPeriodSales: number;
        hasPreFromMoves: boolean;
      }
    >();

    for (const mv of baStockMovesAll) {
      if (!inScopeBaRecord(mv.ba_id, mv.retailer_id)) continue;
      const storeId = baStoreId(mv.ba_id, mv.retailer_id);
      ensureStoreEntity(storeId);
      const k = `${storeId}|${mv.product_id}`;
      const b = baMovBucket.get(k) ?? {
        postToNet: 0,
        inPeriodNet: 0,
        inPeriodOpening: 0,
        inPeriodPurchase: 0,
        inPeriodSales: 0,
        hasPreFromMoves: false,
      };
      const wd = toIstDateStr(mv.created_at);
      const qty = Number(mv.qty ?? 0);
      if (wd > to) {
        b.postToNet += qty;
      } else if (wd < from) {
        b.hasPreFromMoves = true;
      } else {
        b.inPeriodNet += qty;
        if (mv.kind === "opening") {
          b.inPeriodOpening += qty;
        } else if (mv.kind === "sale") {
          b.inPeriodSales += Math.abs(qty);
        } else {
          if (qty >= 0) b.inPeriodPurchase += qty;
          else b.inPeriodSales += Math.abs(qty);
        }
      }
      baMovBucket.set(k, b);
    }

    const allBaStoreSkuKeys = new Set([...liveBaStockMap.keys(), ...baMovBucket.keys()]);
    const entitySkuMovements: StoreSkuMovementRow[] = [];
    const baConsolMap = new Map<string, StockMovementSkuRow>();

    for (const sk of catalog) {
      baConsolMap.set(sk.id, {
        ...sk,
        openingQty: 0,
        openingMrp: 0,
        purchaseQty: 0,
        purchaseMrp: 0,
        salesQty: 0,
        salesMrp: 0,
        closingQty: 0,
        closingMrp: 0,
        salesContributionPct: 0,
      });
    }

    for (const k of allBaStoreSkuKeys) {
      const [storeId, productId] = k.split("|");
      if (!storeId || !productId) continue;
      const sku = skuMap.get(productId);
      if (!sku) continue;
      const ent = ensureStoreEntity(storeId);
      const liveQty = liveBaStockMap.get(k) ?? 0;
      const mv = baMovBucket.get(k) ?? {
        postToNet: 0,
        inPeriodNet: 0,
        inPeriodOpening: 0,
        inPeriodPurchase: 0,
        inPeriodSales: 0,
        hasPreFromMoves: false,
      };

      const closingQty = Math.max(0, liveQty - mv.postToNet);
      const rawStartQty = Math.max(0, closingQty - mv.inPeriodNet);

      // If no movement happened before `from` and store entered initial opening stock inside [from..to], show it cleanly as Opening Stock!
      let openingQty = rawStartQty;
      let purchaseQty = mv.inPeriodPurchase;
      if (!mv.hasPreFromMoves && rawStartQty === 0 && mv.inPeriodOpening > 0) {
        openingQty = mv.inPeriodOpening;
      } else if (mv.inPeriodOpening !== 0) {
        if (mv.inPeriodOpening > 0) purchaseQty += mv.inPeriodOpening;
      }
      const salesQty = mv.inPeriodSales;
      const reconciledOpening = Math.max(0, closingQty + salesQty - purchaseQty);
      if (mv.hasPreFromMoves || rawStartQty > 0) {
        openingQty = reconciledOpening;
      } else if (openingQty === 0 && salesQty > purchaseQty && closingQty === 0) {
        openingQty = Math.max(0, salesQty - purchaseQty);
      }

      if (openingQty === 0 && purchaseQty === 0 && salesQty === 0 && closingQty === 0) continue;

      ent.closingStockQty += closingQty;
      ent.closingStockMrp += closingQty * sku.mrp;

      const row: StoreSkuMovementRow = {
        ...sku,
        entityId: storeId,
        entityName: ent.name,
        entityKind: "store",
        city: ent.city,
        state: ent.state,
        zone: ent.zone,
        openingQty,
        openingMrp: openingQty * sku.mrp,
        purchaseQty,
        purchaseMrp: purchaseQty * sku.mrp,
        salesQty,
        salesMrp: salesQty * sku.mrp,
        closingQty,
        closingMrp: closingQty * sku.mrp,
        salesContributionPct: 0,
      };
      entitySkuMovements.push(row);

      const con = baConsolMap.get(productId);
      if (con) {
        con.openingQty += row.openingQty;
        con.openingMrp += row.openingMrp;
        con.purchaseQty += row.purchaseQty;
        con.purchaseMrp += row.purchaseMrp;
        con.salesQty += row.salesQty;
        con.salesMrp += row.salesMrp;
        con.closingQty += row.closingQty;
        con.closingMrp += row.closingMrp;
      }
    }

    // 4. Party Stock Movement (Distributor, CSA, Depot)
    // Reconstruct cleanly from inventory_moves when migrated, OR from live physical stock + order_items!
    const livePartyStock = new Map<string, number>();
    for (const ds of distStockAll) {
      if (!isAllIndia && !scopedDistIds.has(ds.distributor_id)) continue;
      livePartyStock.set(`dist:${ds.distributor_id}|${ds.product_id}`, Number(ds.physical_qty ?? 0));
    }
    for (const cs of csaStockAll) {
      if (!isAllIndia && !scopedCsaIds.has(cs.csa_id)) continue;
      livePartyStock.set(`csa:${cs.csa_id}|${cs.product_id}`, Number(cs.physical_qty ?? 0));
    }
    for (const dp of depotStockAll) {
      if (!isAllIndia && !scopedDepotIds.has(dp.depot_id)) continue;
      livePartyStock.set(`depot:${dp.depot_id}|${dp.product_id}`, Number(dp.physical_qty ?? 0));
    }

    const partyMoveBucket = new Map<string, { inPurch: number; inSales: number; postNet: number }>();

    if (invMovesRes.ready && invMovesRes.rows.length > 0) {
      for (const m of invMovesRes.rows) {
        const prefix = m.entity_type === "distributor" ? "dist" : m.entity_type === "csa" ? "csa" : "depot";
        const ek = `${prefix}:${m.entity_id}`;
        if (!entityMap.has(ek)) continue;
        const k = `${ek}|${m.product_id}`;
        const b = partyMoveBucket.get(k) ?? { inPurch: 0, inSales: 0, postNet: 0 };
        const wd = toIstDateStr(m.created_at);
        const q = Number(m.qty ?? 0);
        if (wd > to) b.postNet += q;
        else if (wd >= from) {
          if (m.kind === "sale" || q < 0) b.inSales += Math.abs(q);
          else if (m.kind === "purchase" || m.kind === "return" || (m.kind === "adjust" && q > 0)) {
            b.inPurch += q;
          }
        }
        partyMoveBucket.set(k, b);
      }
    } else {
      // Fallback exact derivation from accepted/invoiced/dispatched/delivered orders in [from..to]
      for (const o of validOrders) {
        if (!["accepted", "invoiced", "dispatched", "delivered"].includes(o.status)) continue;
        const items = itemsByOrder.get(o.id) ?? [];
        for (const it of items) {
          const q = Number(it.qty ?? 0) + Number(it.free_qty ?? 0);
          if (q <= 0) continue;
          if (o.kind === "secondary" && o.distributor_id) {
            const k = `dist:${o.distributor_id}|${it.product_id}`;
            const b = partyMoveBucket.get(k) ?? { inPurch: 0, inSales: 0, postNet: 0 };
            b.inSales += q;
            partyMoveBucket.set(k, b);
          } else if (o.kind === "primary") {
            if (o.distributor_id) {
              const kd = `dist:${o.distributor_id}|${it.product_id}`;
              const bd = partyMoveBucket.get(kd) ?? { inPurch: 0, inSales: 0, postNet: 0 };
              bd.inPurch += q;
              partyMoveBucket.set(kd, bd);
            }
            if (o.csa_id) {
              const kc = `csa:${o.csa_id}|${it.product_id}`;
              const bc = partyMoveBucket.get(kc) ?? { inPurch: 0, inSales: 0, postNet: 0 };
              bc.inSales += q;
              partyMoveBucket.set(kc, bc);
            }
          } else if (o.kind === "depot") {
            if (o.csa_id) {
              const kc = `csa:${o.csa_id}|${it.product_id}`;
              const bc = partyMoveBucket.get(kc) ?? { inPurch: 0, inSales: 0, postNet: 0 };
              bc.inPurch += q;
              partyMoveBucket.set(kc, bc);
            }
            if (o.depot_id) {
              const kdp = `depot:${o.depot_id}|${it.product_id}`;
              const bdp = partyMoveBucket.get(kdp) ?? { inPurch: 0, inSales: 0, postNet: 0 };
              bdp.inSales += q;
              partyMoveBucket.set(kdp, bdp);
            }
          } else if (o.kind === "company" && o.depot_id) {
            const kdp = `depot:${o.depot_id}|${it.product_id}`;
            const bdp = partyMoveBucket.get(kdp) ?? { inPurch: 0, inSales: 0, postNet: 0 };
            bdp.inPurch += q;
            partyMoveBucket.set(kdp, bdp);
          }
        }
      }
    }

    const partyConsolMap = new Map<string, StockMovementSkuRow>();
    for (const sk of catalog) {
      partyConsolMap.set(sk.id, {
        ...sk,
        openingQty: 0,
        openingMrp: 0,
        purchaseQty: 0,
        purchaseMrp: 0,
        salesQty: 0,
        salesMrp: 0,
        closingQty: 0,
        closingMrp: 0,
        salesContributionPct: 0,
      });
    }

    const allPartySkuKeys = new Set([...livePartyStock.keys(), ...partyMoveBucket.keys()]);
    for (const k of allPartySkuKeys) {
      const [ek, productId] = k.split("|");
      if (!ek || !productId) continue;
      const ent = entityMap.get(ek);
      const sku = skuMap.get(productId);
      if (!ent || !sku) continue;
      const liveQty = livePartyStock.get(k) ?? 0;
      const mv = partyMoveBucket.get(k) ?? { inPurch: 0, inSales: 0, postNet: 0 };
      const closingQty = Math.max(0, liveQty - mv.postNet);
      const purchaseQty = mv.inPurch;
      const salesQty = mv.inSales;
      const openingQty = Math.max(0, closingQty + salesQty - purchaseQty);
      if (openingQty === 0 && purchaseQty === 0 && salesQty === 0 && closingQty === 0) continue;

      ent.closingStockQty += closingQty;
      ent.closingStockMrp += closingQty * sku.mrp;

      const row: StoreSkuMovementRow = {
        ...sku,
        entityId: ent.id,
        entityName: ent.name,
        entityKind: ent.kind,
        city: ent.city,
        state: ent.state,
        zone: ent.zone,
        openingQty,
        openingMrp: openingQty * sku.mrp,
        purchaseQty,
        purchaseMrp: purchaseQty * sku.mrp,
        salesQty,
        salesMrp: salesQty * sku.mrp,
        closingQty,
        closingMrp: closingQty * sku.mrp,
        salesContributionPct: 0,
      };
      entitySkuMovements.push(row);

      const con = partyConsolMap.get(productId);
      if (con) {
        con.openingQty += row.openingQty;
        con.openingMrp += row.openingMrp;
        con.purchaseQty += row.purchaseQty;
        con.purchaseMrp += row.purchaseMrp;
        con.salesQty += row.salesQty;
        con.salesMrp += row.salesMrp;
        con.closingQty += row.closingQty;
        con.closingMrp += row.closingMrp;
      }
    }

    // Finalize percentages & sorted lists
    const skuPerformance: SkuContributionRow[] = Array.from(skuPerfMap.values()).map(
      ({ _stores, ...rest }) => {
        const totalQty = rest.baQty + rest.secondaryQty;
        const totalMrpValue = rest.baMrpValue + rest.secondaryMrpValue;
        const totalActualValue = rest.baActualValue + rest.secondaryActualValue;
        return {
          ...rest,
          totalQty,
          totalMrpValue,
          totalActualValue,
          activeStoresCount: _stores.size,
        };
      },
    );

    const combinedMrpSales = skuPerformance.reduce((s, r) => s + r.totalMrpValue, 0);
    for (const r of skuPerformance) {
      r.contributionPct =
        combinedMrpSales > 0 ? Math.round(((r.totalMrpValue * 100) / combinedMrpSales) * 100) / 100 : 0;
    }
    skuPerformance.sort(
      (a, b) => b.totalMrpValue - a.totalMrpValue || b.totalQty - a.totalQty || a.name.localeCompare(b.name),
    );

    const finalizeCatList = (map: Map<string, CategoryLevelRow & { _skus: Set<string> }>) => {
      const list = Array.from(map.values()).map(({ _skus, ...rest }) => ({
        ...rest,
        skuCount: _skus.size,
        sharePct:
          combinedMrpSales > 0
            ? Math.round(((rest.totalMrpValue * 100) / combinedMrpSales) * 100) / 100
            : 0,
      }));
      return list.sort((a, b) => b.totalMrpValue - a.totalMrpValue || b.totalQty - a.totalQty);
    };

    const baConsolidatedMovement = Array.from(baConsolMap.values())
      .map((r) => ({
        ...r,
        salesContributionPct:
          combinedMrpSales > 0 ? Math.round(((r.salesMrp * 100) / combinedMrpSales) * 100) / 100 : 0,
      }))
      .sort((a, b) => b.salesMrp - a.salesMrp || b.closingMrp - a.closingMrp || a.name.localeCompare(b.name));

    const partyConsolidatedMovement = Array.from(partyConsolMap.values())
      .map((r) => ({
        ...r,
        salesContributionPct:
          combinedMrpSales > 0 ? Math.round(((r.salesMrp * 100) / combinedMrpSales) * 100) / 100 : 0,
      }))
      .sort((a, b) => b.salesMrp - a.salesMrp || b.closingMrp - a.closingMrp || a.name.localeCompare(b.name));

    const entities = Array.from(entityMap.values()).sort(
      (a, b) =>
        b.baMrpValue + b.orderMrpValue - (a.baMrpValue + a.orderMrpValue) ||
        b.closingStockMrp - a.closingStockMrp ||
        a.name.localeCompare(b.name),
    );

    saleSkuDateWise.sort((a, b) => (a.saleDate < b.saleDate ? 1 : a.saleDate > b.saleDate ? -1 : a.clientName.localeCompare(b.clientName)));

    const sumMov = (rows: StockMovementSkuRow[]) =>
      rows.reduce(
        (acc, r) => {
          acc.opQ += r.openingQty;
          acc.opM += r.openingMrp;
          acc.puQ += r.purchaseQty;
          acc.puM += r.purchaseMrp;
          acc.saQ += r.salesQty;
          acc.saM += r.salesMrp;
          acc.clQ += r.closingQty;
          acc.clM += r.closingMrp;
          return acc;
        },
        { opQ: 0, opM: 0, puQ: 0, puM: 0, saQ: 0, saM: 0, clQ: 0, clM: 0 },
      );

    const baMovTotals = sumMov(baConsolidatedMovement);
    const partyMovTotals = sumMov(partyConsolidatedMovement);

    const categories = Array.from(new Set(catalog.map((c) => c.category))).sort();
    const zones = Array.from(new Set(entities.map((e) => e.zone))).sort();

    return {
      from,
      to,
      isAllIndia,
      hasPartyLedgerTable: invMovesRes.ready,
      summary: {
        totalSkus: catalog.length,
        activeSellingSkus: skuPerformance.filter((s) => s.totalQty > 0).length,
        totalStoresCount: entities.filter((e) => e.kind === "store").length,
        totalPartiesCount: entities.filter((e) => e.kind !== "store").length,
        baQty: skuPerformance.reduce((s, r) => s + r.baQty, 0),
        baMrpSales: skuPerformance.reduce((s, r) => s + r.baMrpValue, 0),
        baActualSales: skuPerformance.reduce((s, r) => s + r.baActualValue, 0),
        secondaryQty: skuPerformance.reduce((s, r) => s + r.secondaryQty, 0),
        secondaryMrpSales: skuPerformance.reduce((s, r) => s + r.secondaryMrpValue, 0),
        secondaryActualSales: skuPerformance.reduce((s, r) => s + r.secondaryActualValue, 0),
        primaryQty: skuPerformance.reduce((s, r) => s + r.primaryQty, 0),
        primaryMrpSales: skuPerformance.reduce((s, r) => s + r.primaryMrpValue, 0),
        combinedQty: skuPerformance.reduce((s, r) => s + r.totalQty, 0),
        combinedMrpSales,
        baOpeningQty: baMovTotals.opQ,
        baOpeningMrp: baMovTotals.opM,
        baPurchaseQty: baMovTotals.puQ,
        baPurchaseMrp: baMovTotals.puM,
        baClosingQty: baMovTotals.clQ,
        baClosingMrp: baMovTotals.clM,
        partyOpeningQty: partyMovTotals.opQ,
        partyOpeningMrp: partyMovTotals.opM,
        partyPurchaseQty: partyMovTotals.puQ,
        partyPurchaseMrp: partyMovTotals.puM,
        partySalesQty: partyMovTotals.saQ,
        partySalesMrp: partyMovTotals.saM,
        partyClosingQty: partyMovTotals.clQ,
        partyClosingMrp: partyMovTotals.clM,
      },
      categories,
      zones,
      entities,
      skuPerformance,
      categoryCompany: finalizeCatList(catCompanyMap),
      categoryByZone: finalizeCatList(catZoneMap),
      categoryByEntity: finalizeCatList(catEntityMap),
      baConsolidatedMovement,
      partyConsolidatedMovement,
      entitySkuMovements,
      saleSkuDateWise,
    };
  });
