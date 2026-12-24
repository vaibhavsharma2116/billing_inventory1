import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  getSkuStockReport,
  type SkuStockReportData,
} from "@/lib/sku-stock-report.functions";
import { useMe, roleLabel, type AppRole } from "@/hooks/useAuth";
import { Section, StatCard } from "@/components/sfa/Shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { downloadReportPdf, rs } from "@/lib/report-pdf";
import { compactInr, inr } from "@/lib/sfa";
import {
  BarChart3,
  Boxes,
  Calendar,
  Download,
  FileSpreadsheet,
  Layers,
  Package,
  Search,
  Store,
  X,
} from "lucide-react";

const CHART_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
];

const todayIso = () => new Date().toISOString().slice(0, 10);
const monthStartIso = () => new Date().toISOString().slice(0, 8) + "01";
const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN") : "—";
const fmtShortDate = (iso: string) => {
  const [y, m, d] = iso.split("-");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d}-${months[Number(m) - 1] ?? m}-${y}`;
};

function lastMonthRange(): [string, string] {
  const now = new Date();
  const s = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const e = new Date(now.getFullYear(), now.getMonth(), 0);
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return [fmt(s), fmt(e)];
}

function currentQuarterRange(): [string, string] {
  const now = new Date();
  const qStartMonth = Math.floor(now.getMonth() / 3) * 3;
  const s = `${now.getFullYear()}-${String(qStartMonth + 1).padStart(2, "0")}-01`;
  return [s, todayIso()];
}

function currentYearRange(): [string, string] {
  const now = new Date();
  return [`${now.getFullYear()}-01-01`, todayIso()];
}

export function SkuStockIntelligence({
  from: propFrom,
  to: propTo,
  onDateRangeChange,
}: {
  from?: string;
  to?: string;
  onDateRangeChange?: (nextFrom: string, nextTo: string) => void;
}) {
  const { data: me } = useMe();
  const fetchReport = useServerFn(getSkuStockReport);

  const [localFrom, setLocalFrom] = useState(monthStartIso);
  const [localTo, setLocalTo] = useState(todayIso);
  const from = propFrom ?? localFrom;
  const to = propTo ?? localTo;

  const setRange = (nextFrom: string, nextTo: string) => {
    if (onDateRangeChange) {
      onDateRangeChange(nextFrom, nextTo);
    } else {
      setLocalFrom(nextFrom);
      setLocalTo(nextTo);
    }
  };

  const [search, setSearch] = useState("");
  const [zoneFilter, setZoneFilter] = useState("all");
  const [catFilter, setCatFilter] = useState("all");
  const [entityFilter, setEntityFilter] = useState("all");
  const [catLevel, setCatLevel] = useState<"company" | "zone" | "entity">("company");
  const [skuFilterMode, setSkuFilterMode] = useState<"all" | "selling" | "zero">("all");
  const [stockScope, setStockScope] = useState<"ba" | "party">("ba");
  const [stockView, setStockView] = useState<"consolidated" | "entity">("consolidated");
  const [subTab, setSubTab] = useState("category");

  const { data, isLoading, error } = useQuery<SkuStockReportData>({
    queryKey: ["sku-stock-intelligence", me?.profile?.id ?? null, from, to],
    enabled: !!me?.profile?.id,
    queryFn: () => fetchReport({ data: { from, to } }),
  });

  const summary = data?.summary;
  const skuPerformance = data?.skuPerformance ?? [];
  const entities = data?.entities ?? [];
  const selectedEntity = useMemo(
    () => (entityFilter !== "all" ? entities.find((e) => e.id === entityFilter) : undefined),
    [entities, entityFilter],
  );
  const hasGlobalFilter =
    Boolean(search.trim()) ||
    zoneFilter !== "all" ||
    catFilter !== "all" ||
    entityFilter !== "all";

  const entityOptions = useMemo(() => {
    return entities.filter((e) => zoneFilter === "all" || e.zone === zoneFilter);
  }, [entities, zoneFilter]);

  const matchesSaleEntity = (
    r: SkuStockReportData["saleSkuDateWise"][number],
  ): boolean => {
    if (entityFilter === "all") return true;
    if (r.entityId && r.entityId === entityFilter) return true;
    if (r.distributorEntityId && r.distributorEntityId === entityFilter) return true;
    if (selectedEntity && r.clientName && r.clientName === selectedEntity.name) return true;
    return false;
  };

  const filteredSaleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.saleSkuDateWise ?? []).filter((r) => {
      if (zoneFilter !== "all" && r.clientZone !== zoneFilter && r.empZone !== zoneFilter) return false;
      if (catFilter !== "all" && r.category !== catFilter) return false;
      if (!matchesSaleEntity(r)) return false;
      if (!q) return true;
      return [
        r.empName,
        r.clientName,
        r.distributorName,
        r.category,
        r.uniqueCode,
        r.productName,
        r.variantName,
        r.shadeName,
        r.shadeNumber,
        r.barcode,
      ].some((v) => v.toLowerCase().includes(q));
    });
  }, [data?.saleSkuDateWise, zoneFilter, catFilter, entityFilter, selectedEntity, search]);

  const filteredSkus = useMemo(() => {
    const q = search.trim().toLowerCase();
    let baseList = skuPerformance;

    if (zoneFilter !== "all" || entityFilter !== "all") {
      const storeTracker = new Map<string, Set<string>>();
      const map = new Map(
        skuPerformance.map((s) => [
          s.id,
          {
            ...s,
            baQty: 0,
            baActualValue: 0,
            baMrpValue: 0,
            secondaryQty: 0,
            secondaryActualValue: 0,
            secondaryMrpValue: 0,
            primaryQty: 0,
            primaryActualValue: 0,
            primaryMrpValue: 0,
            totalQty: 0,
            totalActualValue: 0,
            totalMrpValue: 0,
            contributionPct: 0,
            activeStoresCount: 0,
          },
        ]),
      );

      for (const r of data?.saleSkuDateWise ?? []) {
        if (zoneFilter !== "all" && r.clientZone !== zoneFilter && r.empZone !== zoneFilter) continue;
        if (!matchesSaleEntity(r)) continue;
        const row = [...map.values()].find(
          (item) => item.sku === r.uniqueCode || item.id.slice(0, 8).toUpperCase() === r.productId,
        );
        if (!row) continue;
        if (r.source === "BA Counter") {
          row.baQty += r.saleQty;
          row.baActualValue += r.saleAmount;
          row.baMrpValue += r.mrpSaleAmount;
        } else {
          row.secondaryQty += r.saleQty;
          row.secondaryActualValue += r.saleAmount;
          row.secondaryMrpValue += r.mrpSaleAmount;
        }
        row.totalQty += r.saleQty;
        row.totalActualValue += r.saleAmount;
        row.totalMrpValue += r.mrpSaleAmount;
        const stSet = storeTracker.get(row.id) ?? new Set<string>();
        stSet.add(r.entityId || r.clientId || r.clientName);
        storeTracker.set(row.id, stSet);
      }

      const sliceTotalMrp = [...map.values()].reduce((s, r) => s + r.totalMrpValue, 0);
      baseList = [...map.values()]
        .map((r) => ({
          ...r,
          activeStoresCount: storeTracker.get(r.id)?.size ?? 0,
          contributionPct:
            sliceTotalMrp > 0 ? Number(((r.totalMrpValue * 100) / sliceTotalMrp).toFixed(2)) : 0,
        }))
        .sort((a, b) => b.totalMrpValue - a.totalMrpValue || b.totalQty - a.totalQty);
    }

    return baseList.filter((s) => {
      if (catFilter !== "all" && s.category !== catFilter) return false;
      if (skuFilterMode === "selling" && s.totalQty <= 0) return false;
      if (skuFilterMode === "zero" && s.totalQty > 0) return false;
      if (!q) return true;
      return [s.name, s.sku, s.category, s.barcode, s.shadeName, s.shadeNumber].some((v) =>
        v.toLowerCase().includes(q),
      );
    });
  }, [skuPerformance, data?.saleSkuDateWise, search, zoneFilter, catFilter, entityFilter, selectedEntity, skuFilterMode]);

  const filteredCatRows = useMemo(() => {
    const q = search.trim().toLowerCase();

    if (catLevel === "company") {
      let rows: SkuStockReportData["categoryCompany"] = [];
      if (zoneFilter === "all" && entityFilter === "all") {
        rows = data?.categoryCompany ?? [];
      } else {
        const grouped = new Map<string, SkuStockReportData["categoryCompany"][number]>();
        for (const r of data?.categoryByEntity ?? []) {
          if (zoneFilter !== "all" && r.zone !== zoneFilter) continue;
          if (entityFilter !== "all" && r.entityId !== entityFilter) continue;
          const prev = grouped.get(r.category) ?? {
            category: r.category,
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
          };
          prev.skuCount = Math.max(prev.skuCount, r.skuCount);
          prev.baQty += r.baQty;
          prev.baMrpValue += r.baMrpValue;
          prev.baActualValue += r.baActualValue;
          prev.orderQty += r.orderQty;
          prev.orderMrpValue += r.orderMrpValue;
          prev.orderActualValue += r.orderActualValue;
          prev.totalQty += r.totalQty;
          prev.totalMrpValue += r.totalMrpValue;
          grouped.set(r.category, prev);
        }
        const totalSlice = [...grouped.values()].reduce((s, r) => s + r.totalMrpValue, 0);
        rows = [...grouped.values()]
          .map((r) => ({
            ...r,
            sharePct: totalSlice > 0 ? Number(((r.totalMrpValue * 100) / totalSlice).toFixed(2)) : 0,
          }))
          .sort((a, b) => b.totalMrpValue - a.totalMrpValue);
      }

      return rows.filter((r) => {
        if (catFilter !== "all" && r.category !== catFilter) return false;
        if (!q) return true;
        return r.category.toLowerCase().includes(q);
      });
    }

    const source =
      catLevel === "zone" && entityFilter === "all"
        ? data?.categoryByZone ?? []
        : data?.categoryByEntity ?? [];
    return source.filter((r) => {
      if (catFilter !== "all" && r.category !== catFilter) return false;
      if (zoneFilter !== "all" && r.zone !== zoneFilter) return false;
      if (entityFilter !== "all" && r.entityId !== entityFilter) return false;
      if (!q) return true;
      return [r.category, r.zone ?? "", r.state ?? "", r.entityName ?? ""].some((v) =>
        v.toLowerCase().includes(q),
      );
    });
  }, [data, catLevel, catFilter, zoneFilter, entityFilter, search]);

  const catChartData = useMemo(() => {
    if (catLevel === "company") {
      return filteredCatRows.map((r) => ({
        label: r.category,
        totalMrpValue: r.totalMrpValue,
      }));
    }
    if (catLevel === "zone" && zoneFilter === "all" && entityFilter === "all") {
      const byZone = new Map<string, number>();
      for (const r of filteredCatRows) {
        const z = r.zone || "OTHER";
        byZone.set(z, (byZone.get(z) ?? 0) + r.totalMrpValue);
      }
      return [...byZone.entries()]
        .map(([label, totalMrpValue]) => ({ label, totalMrpValue }))
        .sort((a, b) => b.totalMrpValue - a.totalMrpValue);
    }
    if (catLevel === "entity" && entityFilter === "all") {
      const byEnt = new Map<string, number>();
      for (const r of filteredCatRows) {
        const nm = r.entityName || "Store";
        byEnt.set(nm, (byEnt.get(nm) ?? 0) + r.totalMrpValue);
      }
      return [...byEnt.entries()]
        .map(([label, totalMrpValue]) => ({ label, totalMrpValue }))
        .sort((a, b) => b.totalMrpValue - a.totalMrpValue)
        .slice(0, 12);
    }
    return filteredCatRows.map((r) => ({
      label: r.category,
      totalMrpValue: r.totalMrpValue,
    }));
  }, [filteredCatRows, catLevel, zoneFilter, entityFilter]);

  const filteredMovements = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (stockView === "consolidated") {
      if (zoneFilter === "all" && entityFilter === "all") {
        const base =
          stockScope === "ba"
            ? data?.baConsolidatedMovement ?? []
            : data?.partyConsolidatedMovement ?? [];
        return base.filter((r) => {
          if (catFilter !== "all" && r.category !== catFilter) return false;
          if (!q) return true;
          return [r.name, r.sku, r.category, r.barcode, r.shadeName, r.shadeNumber].some((v) =>
            v.toLowerCase().includes(q),
          );
        });
      }

      const bySku = new Map<string, SkuStockReportData["baConsolidatedMovement"][number]>();
      for (const r of data?.entitySkuMovements ?? []) {
        if (stockScope === "ba" ? r.entityKind !== "store" : r.entityKind === "store") continue;
        if (zoneFilter !== "all" && r.zone !== zoneFilter) continue;
        if (entityFilter !== "all" && r.entityId !== entityFilter) continue;
        if (catFilter !== "all" && r.category !== catFilter) continue;
        if (
          q &&
          ![
            r.name,
            r.sku,
            r.category,
            r.barcode,
            r.shadeName,
            r.shadeNumber,
            r.entityName,
            r.city,
            r.state,
          ].some((v) => v.toLowerCase().includes(q))
        ) {
          continue;
        }
        const prev = bySku.get(r.id) ?? {
          id: r.id,
          sku: r.sku,
          name: r.name,
          category: r.category,
          mrp: r.mrp,
          ptr: r.ptr,
          pts: r.pts,
          csaRate: r.csaRate,
          packingSize: r.packingSize,
          barcode: r.barcode,
          shadeName: r.shadeName,
          shadeNumber: r.shadeNumber,
          openingQty: 0,
          openingMrp: 0,
          purchaseQty: 0,
          purchaseMrp: 0,
          salesQty: 0,
          salesMrp: 0,
          closingQty: 0,
          closingMrp: 0,
          salesContributionPct: 0,
        };
        prev.openingQty += r.openingQty;
        prev.openingMrp += r.openingMrp;
        prev.purchaseQty += r.purchaseQty;
        prev.purchaseMrp += r.purchaseMrp;
        prev.salesQty += r.salesQty;
        prev.salesMrp += r.salesMrp;
        prev.closingQty += r.closingQty;
        prev.closingMrp += r.closingMrp;
        bySku.set(r.id, prev);
      }
      const totalSliceSales = [...bySku.values()].reduce((s, r) => s + r.salesMrp, 0);
      return [...bySku.values()]
        .map((r) => ({
          ...r,
          salesContributionPct:
            totalSliceSales > 0 ? Number(((r.salesMrp * 100) / totalSliceSales).toFixed(2)) : 0,
        }))
        .sort((a, b) => b.salesMrp - a.salesMrp || b.closingMrp - a.closingMrp);
    }

    return (data?.entitySkuMovements ?? []).filter((r) => {
      if (stockScope === "ba" ? r.entityKind !== "store" : r.entityKind === "store") return false;
      if (zoneFilter !== "all" && r.zone !== zoneFilter) return false;
      if (entityFilter !== "all" && r.entityId !== entityFilter) return false;
      if (catFilter !== "all" && r.category !== catFilter) return false;
      if (!q) return true;
      return [
        r.name,
        r.sku,
        r.category,
        r.barcode,
        r.shadeName,
        r.shadeNumber,
        r.entityName,
        r.city,
        r.state,
      ].some((v) => v.toLowerCase().includes(q));
    });
  }, [data, stockView, stockScope, zoneFilter, entityFilter, catFilter, search]);

  const filteredEntities = useMemo(() => {
    const q = search.trim().toLowerCase();
    let baseList = entities;

    if (catFilter !== "all") {
      const catStats = new Map<
        string,
        {
          baQty: number;
          baMrpValue: number;
          baActualValue: number;
          orderQty: number;
          orderMrpValue: number;
          orderActualValue: number;
          closingQty: number;
          closingMrp: number;
        }
      >();
      const blankStat = () => ({
        baQty: 0,
        baMrpValue: 0,
        baActualValue: 0,
        orderQty: 0,
        orderMrpValue: 0,
        orderActualValue: 0,
        closingQty: 0,
        closingMrp: 0,
      });
      for (const c of data?.categoryByEntity ?? []) {
        if (c.category !== catFilter || !c.entityId) continue;
        const st = catStats.get(c.entityId) ?? blankStat();
        st.baQty += c.baQty;
        st.baMrpValue += c.baMrpValue;
        st.baActualValue += c.baActualValue;
        st.orderQty += c.orderQty;
        st.orderMrpValue += c.orderMrpValue;
        st.orderActualValue += c.orderActualValue;
        catStats.set(c.entityId, st);
      }
      for (const m of data?.entitySkuMovements ?? []) {
        if (m.category !== catFilter) continue;
        const st = catStats.get(m.entityId) ?? blankStat();
        st.closingQty += m.closingQty;
        st.closingMrp += m.closingMrp;
        catStats.set(m.entityId, st);
      }

      baseList = entities
        .filter((e) => entityFilter === e.id || catStats.has(e.id))
        .map((e) => {
          const st = catStats.get(e.id);
          return {
            ...e,
            baQty: st?.baQty ?? 0,
            baMrpValue: st?.baMrpValue ?? 0,
            baActualValue: st?.baActualValue ?? 0,
            orderQty: st?.orderQty ?? 0,
            orderMrpValue: st?.orderMrpValue ?? 0,
            orderActualValue: st?.orderActualValue ?? 0,
            closingStockQty: st?.closingQty ?? 0,
            closingStockMrp: st?.closingMrp ?? 0,
          };
        })
        .sort(
          (a, b) =>
            b.baMrpValue + b.orderMrpValue - (a.baMrpValue + a.orderMrpValue) ||
            b.closingStockMrp - a.closingStockMrp,
        );
    }

    return baseList.filter((e) => {
      if (zoneFilter !== "all" && e.zone !== zoneFilter) return false;
      if (entityFilter !== "all" && e.id !== entityFilter) return false;
      if (!q) return true;
      return [e.name, e.city, e.state, e.zone, e.distributorName, e.subType].some((v) =>
        v.toLowerCase().includes(q),
      );
    });
  }, [entities, data?.categoryByEntity, data?.entitySkuMovements, zoneFilter, entityFilter, catFilter, search]);

  const kpis = useMemo(() => {
    if (!hasGlobalFilter && summary) {
      const tSku = skuPerformance[0] && skuPerformance[0].totalQty > 0 ? skuPerformance[0] : null;
      const tCat = data?.categoryCompany?.[0] ?? null;
      return {
        combinedMrpSales: summary.combinedMrpSales,
        combinedQty: summary.combinedQty,
        baQty: summary.baQty,
        secondaryQty: summary.secondaryQty,
        baClosingMrp: summary.baClosingMrp,
        baClosingQty: summary.baClosingQty,
        baPurchaseQty: summary.baPurchaseQty,
        partyClosingMrp: summary.partyClosingMrp,
        partyClosingQty: summary.partyClosingQty,
        partiesCount: summary.totalPartiesCount,
        activeSellingSkus: summary.activeSellingSkus,
        totalSkus: summary.totalSkus,
        topSku: tSku,
        topCategory: tCat,
      };
    }

    const sellingSkus = filteredSkus.filter((s) => s.totalQty > 0);
    const baQty = filteredSkus.reduce((s, r) => s + r.baQty, 0);
    const secondaryQty = filteredSkus.reduce((s, r) => s + r.secondaryQty, 0);
    const combinedMrpSales = filteredSkus.reduce((s, r) => s + r.totalMrpValue, 0);

    let baClosingQty = 0;
    let baClosingMrp = 0;
    let baPurchaseQty = 0;
    let partyClosingQty = 0;
    let partyClosingMrp = 0;
    const partySet = new Set<string>();

    const q = search.trim().toLowerCase();
    for (const m of data?.entitySkuMovements ?? []) {
      if (zoneFilter !== "all" && m.zone !== zoneFilter) continue;
      if (entityFilter !== "all" && m.entityId !== entityFilter) continue;
      if (catFilter !== "all" && m.category !== catFilter) continue;
      if (
        q &&
        ![m.name, m.sku, m.category, m.barcode, m.shadeName, m.shadeNumber, m.entityName, m.city, m.state].some(
          (v) => v.toLowerCase().includes(q),
        )
      ) {
        continue;
      }
      if (m.entityKind === "store") {
        baClosingQty += m.closingQty;
        baClosingMrp += m.closingMrp;
        baPurchaseQty += m.purchaseQty;
      } else {
        partyClosingQty += m.closingQty;
        partyClosingMrp += m.closingMrp;
        partySet.add(m.entityId);
      }
    }

    // Aggregate top category from filtered SKUs for exact accuracy across all filter combos
    const catTotals = new Map<string, number>();
    for (const s of sellingSkus) {
      catTotals.set(s.category, (catTotals.get(s.category) ?? 0) + s.totalMrpValue);
    }
    const sortedCats = [...catTotals.entries()].sort((a, b) => b[1] - a[1]);
    const topCatEntry = sortedCats[0];
    const tCat = topCatEntry
      ? {
          category: topCatEntry[0],
          totalMrpValue: topCatEntry[1],
          sharePct:
            combinedMrpSales > 0 ? Number(((topCatEntry[1] * 100) / combinedMrpSales).toFixed(2)) : 0,
        }
      : null;

    return {
      combinedMrpSales,
      combinedQty: baQty + secondaryQty,
      baQty,
      secondaryQty,
      baClosingMrp,
      baClosingQty,
      baPurchaseQty,
      partyClosingMrp,
      partyClosingQty,
      partiesCount: partySet.size,
      activeSellingSkus: sellingSkus.length,
      totalSkus: filteredSkus.length,
      topSku: sellingSkus[0] ?? null,
      topCategory: tCat,
    };
  }, [hasGlobalFilter, summary, skuPerformance, data, filteredSkus, search, zoneFilter, catFilter, entityFilter]);

  const topSku = kpis.topSku;
  const topCategory = kpis.topCategory;

  const exportFullExcel = async () => {
    if (!data) return;
    try {
      const XLSX = await import("xlsx");
      const wb = XLSX.utils.book_new();
      const periodBanner = `From ${fmtShortDate(from)} To ${fmtShortDate(to)}`;

      // Sheet 1: Exact SaleSKUDateWise matching management screenshot layout
      const saleHead = [
        "Sale Date",
        "Sale ID",
        "Emp Zone",
        "Emp State",
        "Emp City",
        "Emp ID",
        "Employee Name",
        "Employee Mobile",
        "Emp Designation",
        "Reporting Head Emp ID",
        "Reporting Head Name",
        "Reporting Head Designation",
        "Client Zone",
        "Client State",
        "Client City",
        "Client ID",
        "Client Name(Store Name)",
        "Client Type",
        "Sub Type",
        "DistributorId",
        "DistributorName",
        "DistributorType",
        "Category",
        "Unique Code",
        "Product Name",
        "Product_Id",
        "Variant Name",
        "Variant_Id",
        "Shade Name",
        "Shade Number",
        "Bar Code",
        "Product MRP",
        "Sale Quantity",
        "Sale Amount",
        "MRP Sale Value",
        "Channel Source",
      ];
      const saleSheetRows: (string | number)[][] = [
        ["SaleSKUDateWise"],
        [periodBanner],
        saleHead,
        ...filteredSaleRows.map((r) => [
          fmtShortDate(r.saleDate),
          r.saleId,
          r.empZone,
          r.empState,
          r.empCity,
          r.empId,
          r.empName,
          r.empMobile,
          r.empDesignation,
          r.headEmpId,
          r.headName,
          r.headDesignation,
          r.clientZone,
          r.clientState,
          r.clientCity,
          r.clientId,
          r.clientName,
          r.clientType,
          r.subType,
          r.distributorId,
          r.distributorName,
          r.distributorType,
          r.category,
          r.uniqueCode,
          r.productName,
          r.productId,
          r.variantName,
          r.uniqueCode || r.productId,
          r.shadeName,
          r.shadeNumber,
          r.barcode,
          r.productMrp,
          r.saleQty,
          r.saleAmount,
          r.mrpSaleAmount,
          r.source,
        ]),
      ];
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.aoa_to_sheet(saleSheetRows),
        "SaleSKUDateWise",
      );

      // Sheet 2: Consolidated Stock Movement (respects active filters)
      const stockHead = [
        "SKU Code",
        "Product Name",
        "Category",
        "Shade Number",
        "Shade Name",
        "Bar Code",
        "MRP",
        "Opening Qty",
        "Opening MRP Value",
        "Purchase/Recv Qty",
        "Purchase/Recv MRP Value",
        "Sales Qty",
        "Sales MRP Value",
        "Closing Qty",
        "Closing MRP Value",
        "Sales Contribution %",
      ];
      const baMov = filteredMovements.map((r) => [
        r.sku,
        r.name,
        r.category,
        r.shadeNumber,
        r.shadeName,
        r.barcode,
        r.mrp,
        r.openingQty,
        r.openingMrp,
        r.purchaseQty,
        r.purchaseMrp,
        r.salesQty,
        r.salesMrp,
        r.closingQty,
        r.closingMrp,
        r.salesContributionPct,
      ]);
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.aoa_to_sheet([["Store / BA Stock Movement"], [periodBanner], stockHead, ...baMov]),
        "Store_Stock_Movement",
      );

      // Sheet 3: Store-Wise Stock Movement (filtered)
      const storeMovHead = [
        "Store / Party",
        "Type",
        "Zone",
        "State",
        "City",
        ...stockHead,
      ];
      const qExp = search.trim().toLowerCase();
      const storeMovRows = data.entitySkuMovements
        .filter((r) => {
          if (zoneFilter !== "all" && r.zone !== zoneFilter) return false;
          if (entityFilter !== "all" && r.entityId !== entityFilter) return false;
          if (catFilter !== "all" && r.category !== catFilter) return false;
          if (
            qExp &&
            ![r.name, r.sku, r.category, r.barcode, r.shadeName, r.shadeNumber, r.entityName, r.city, r.state].some(
              (v) => v.toLowerCase().includes(qExp),
            )
          ) {
            return false;
          }
          return true;
        })
        .map((r) => [
          r.entityName,
          r.entityKind,
          r.zone,
          r.state,
          r.city,
          r.sku,
          r.name,
          r.category,
          r.shadeNumber,
          r.shadeName,
          r.barcode,
          r.mrp,
          r.openingQty,
          r.openingMrp,
          r.purchaseQty,
          r.purchaseMrp,
          r.salesQty,
          r.salesMrp,
          r.closingQty,
          r.closingMrp,
          r.salesContributionPct,
        ]);
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.aoa_to_sheet([["Store & Party-Wise SKU Movement"], [periodBanner], storeMovHead, ...storeMovRows]),
        "StoreWise_SKU_Movement",
      );

      // Sheet 4: SKU Contribution & Master (filtered)
      const skuHead = [
        "SKU Code",
        "Product Name",
        "Category",
        "Shade Number",
        "Shade Name",
        "Bar Code",
        "MRP",
        "BA Counter Qty",
        "BA MRP Sales",
        "BA Actual Sales",
        "Secondary Qty",
        "Secondary MRP Sales",
        "Total Qty",
        "Total MRP Sales",
        "Contribution %",
        "Active Stores",
      ];
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.aoa_to_sheet([
          ["SKU Performance & Contribution %"],
          [periodBanner],
          skuHead,
          ...filteredSkus.map((s) => [
            s.sku,
            s.name,
            s.category,
            s.shadeNumber,
            s.shadeName,
            s.barcode,
            s.mrp,
            s.baQty,
            s.baMrpValue,
            s.baActualValue,
            s.secondaryQty,
            s.secondaryMrpValue,
            s.totalQty,
            s.totalMrpValue,
            s.contributionPct,
            s.activeStoresCount,
          ]),
        ]),
        "SKU_Contribution",
      );

      // Sheet 5: Category Wise (Filtered + Zone)
      const catHead = [
        "Category",
        "Zone",
        "SKUs",
        "BA Qty",
        "BA MRP Value",
        "Trade Qty",
        "Trade MRP Value",
        "Total Qty",
        "Total MRP Value",
        "Share %",
      ];
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.aoa_to_sheet([
          ["Category-Wise MRP Sales"],
          [periodBanner],
          catHead,
          ...filteredCatRows.map((c) => [
            c.category,
            c.zone ?? (zoneFilter !== "all" ? zoneFilter : "ALL INDIA"),
            c.skuCount,
            c.baQty,
            c.baMrpValue,
            c.orderQty,
            c.orderMrpValue,
            c.totalQty,
            c.totalMrpValue,
            c.sharePct,
          ]),
          [],
          ["Zone-Wise Category Breakdown"],
          catHead,
          ...data.categoryByZone
            .filter(
              (c) =>
                (zoneFilter === "all" || c.zone === zoneFilter) &&
                (catFilter === "all" || c.category === catFilter),
            )
            .map((c) => [
              c.category,
              c.zone ?? "OTHER",
              c.skuCount,
              c.baQty,
              c.baMrpValue,
              c.orderQty,
              c.orderMrpValue,
              c.totalQty,
              c.totalMrpValue,
              c.sharePct,
            ]),
        ]),
        "Category_MRP_Sales",
      );

      XLSX.writeFile(wb, `poppik-sku-stock-report-${from}-to-${to}.xlsx`);
      toast.success("Complete Excel workbook downloaded");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const exportPdfSummary = () => {
    if (!data) return;
    const mgrName = me?.profile?.full_name || "Management";
    const mgrRole = roleLabel[(me?.role ?? "super_admin") as AppRole] ?? "User";
    downloadReportPdf({
      fileName: `poppik-sku-stock-${from}-to-${to}.pdf`,
      title: `SKU, Category & Stock Report (${mgrName})`,
      subtitle: `${mgrRole} • ${fmtDate(from)} → ${fmtDate(to)}${data.isAllIndia ? " • All India" : ""}`,
      meta: [
        `Total MRP Sales: ${rs(kpis.combinedMrpSales)} (${kpis.combinedQty} units) | Active SKUs: ${kpis.activeSellingSkus}/${kpis.totalSkus}`,
        `BA Counter Closing Stock: ${rs(kpis.baClosingMrp)} (${kpis.baClosingQty} pcs) | Dist/CSA/Depot Stock: ${rs(kpis.partyClosingMrp)} (${kpis.partyClosingQty} pcs)`,
      ],
      tables: [
        {
          title: "Category-Wise MRP Sales & % Contribution",
          head: ["Category", "SKUs", "Units", "MRP Sales", "Share %"],
          align: ["left", "right", "right", "right", "right"],
          rows: filteredCatRows.map((c) => [
            c.category,
            String(c.skuCount),
            String(c.totalQty),
            rs(c.totalMrpValue),
            `${c.sharePct}%`,
          ]),
        },
        {
          title: "Top SKUs & Stock Movement (Store Consolidated)",
          head: ["SKU", "Product / Shade", "MRP", "Open", "Recv", "Sale", "Close", "Close MRP"],
          align: ["left", "left", "right", "right", "right", "right", "right", "right"],
          rows: filteredMovements.slice(0, 60).map((r) => [
            r.sku,
            `${r.name}${r.shadeName ? ` (${r.shadeName})` : ""}`,
            rs(r.mrp),
            String(r.openingQty),
            String(r.purchaseQty),
            String(r.salesQty),
            String(r.closingQty),
            rs(r.closingMrp),
          ]),
        },
      ],
    }).catch((e: Error) => toast.error(e.message));
  };

  const today = todayIso();
  const thisMonth = monthStartIso();
  const [lmFrom, lmTo] = lastMonthRange();
  const [qFrom, qTo] = currentQuarterRange();
  const [yFrom, yTo] = currentYearRange();

  return (
    <div className="space-y-4">
      {/* Date Presets & Custom Range */}
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-2xl border border-border/70 bg-card p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="flex items-center gap-1 px-1 text-xs font-medium text-muted-foreground">
            <Calendar className="size-3.5" /> Period:
          </span>
          {[
            { label: "Monthly (This)", f: thisMonth, t: today },
            { label: "Last Month", f: lmFrom, t: lmTo },
            { label: "Quarterly", f: qFrom, t: qTo },
            { label: "Yearly", f: yFrom, t: yTo },
          ].map((p) => (
            <Button
              key={p.label}
              size="sm"
              variant={from === p.f && to === p.t ? "default" : "outline"}
              className="h-7 px-2.5 text-xs"
              onClick={() => setRange(p.f, p.t)}
            >
              {p.label}
            </Button>
          ))}
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label className="text-[10px] uppercase text-muted-foreground">From</Label>
            <Input
              type="date"
              className="h-8 w-36 text-xs"
              value={from}
              onChange={(e) => setRange(e.target.value, to)}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-[10px] uppercase text-muted-foreground">To</Label>
            <Input
              type="date"
              className="h-8 w-36 text-xs"
              value={to}
              onChange={(e) => setRange(from, e.target.value)}
            />
          </div>
          <Button size="sm" variant="default" className="h-8" onClick={exportFullExcel} disabled={!data}>
            <FileSpreadsheet className="mr-1 size-3.5" /> Excel (SaleSKUDateWise)
          </Button>
          <Button size="sm" variant="outline" className="h-8" onClick={exportPdfSummary} disabled={!data}>
            <Download className="mr-1 size-3.5" /> PDF
          </Button>
        </div>
      </div>

      {/* Headline KPIs */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          label="Total MRP Sales"
          value={compactInr(kpis.combinedMrpSales)}
          tone="success"
          hint={`${kpis.combinedQty} units (${kpis.baQty} BA + ${kpis.secondaryQty} Trade)`}
        />
        <StatCard
          label="BA Counter Closing Stock"
          value={compactInr(kpis.baClosingMrp)}
          tone="primary"
          hint={`${kpis.baClosingQty} pcs • Recv ${kpis.baPurchaseQty} pcs`}
        />
        <StatCard
          label="Dist / CSA / Depot Stock"
          value={compactInr(kpis.partyClosingMrp)}
          tone="warning"
          hint={`${kpis.partyClosingQty} pcs across ${kpis.partiesCount} parties`}
        />
        <StatCard
          label="Active Selling SKUs"
          value={`${kpis.activeSellingSkus} / ${kpis.totalSkus}`}
          hint={topSku ? `Top: ${topSku.sku} (${topSku.contributionPct}%)` : "No sales"}
        />
        <StatCard
          label="Top Category (MRP)"
          value={topCategory ? compactInr(topCategory.totalMrpValue) : "—"}
          tone="primary"
          hint={topCategory ? `${topCategory.category} (${topCategory.sharePct}%)` : "—"}
        />
      </div>

      {/* Global Search & Filters */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border/60 bg-muted/20 p-2.5">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
          <Input
            className="h-8 bg-background pl-8 text-xs"
            placeholder="Search SKU code, product name, shade, barcode, store, or distributor…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <Select value={zoneFilter} onValueChange={(v) => { setZoneFilter(v); setEntityFilter("all"); }}>
          <SelectTrigger className="h-8 w-[140px] bg-background text-xs">
            <SelectValue placeholder="All Zones" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Zones</SelectItem>
            {(data?.zones ?? []).map((z) => (
              <SelectItem key={z} value={z}>{z}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={catFilter} onValueChange={setCatFilter}>
          <SelectTrigger className="h-8 w-[150px] bg-background text-xs">
            <SelectValue placeholder="All Categories" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Categories</SelectItem>
            {(data?.categories ?? []).map((c) => (
              <SelectItem key={c} value={c}>{c}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={entityFilter}
          onValueChange={(val) => {
            setEntityFilter(val);
            if (val !== "all") {
              const picked = entities.find((e) => e.id === val);
              if (picked) {
                setStockScope(picked.kind === "store" ? "ba" : "party");
              }
            }
          }}
        >
          <SelectTrigger className="h-8 w-[220px] bg-background text-xs">
            <SelectValue placeholder="All Stores / Parties" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Stores &amp; Parties (Consolidated)</SelectItem>
            {entityOptions.map((e) => (
              <SelectItem key={e.id} value={e.id}>
                {e.name} ({e.subType})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {hasGlobalFilter ? (
          <Button
            size="sm"
            variant="ghost"
            className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => {
              setSearch("");
              setZoneFilter("all");
              setCatFilter("all");
              setEntityFilter("all");
            }}
          >
            <X className="mr-1 size-3.5" /> Reset
          </Button>
        ) : null}
      </div>

      {isLoading ? (
        <p className="py-6 text-sm text-muted-foreground">Computing SKU, Category & Stock movements…</p>
      ) : error ? (
        <p className="py-4 text-sm text-destructive">{(error as Error).message}</p>
      ) : (
        <Tabs value={subTab} onValueChange={setSubTab}>
          <TabsList className="h-auto min-h-10 flex-wrap gap-1.5 p-1.5 overflow-visible">
            <TabsTrigger value="category">
              <BarChart3 className="mr-1 size-3.5" /> Category MRP Sales
            </TabsTrigger>
            <TabsTrigger value="sku">
              <Package className="mr-1 size-3.5" /> SKU Contribution ({filteredSkus.length})
            </TabsTrigger>
            <TabsTrigger value="movement">
              <Boxes className="mr-1 size-3.5" /> Opening / Purchase / Sales / Closing
            </TabsTrigger>
            <TabsTrigger value="stores">
              <Store className="mr-1 size-3.5" /> Store / Party Wise ({filteredEntities.length})
            </TabsTrigger>
            <TabsTrigger value="datewise">
              <Layers className="mr-1 size-3.5" /> SaleSKUDateWise ({filteredSaleRows.length})
            </TabsTrigger>
          </TabsList>

          {/* TAB 1: CATEGORY-WISE MRP SALES */}
          <TabsContent value="category" className="space-y-4">
            <Section title="Dashboard — Category-Wise MRP Sales & Share %">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 rounded-xl border border-border/60 p-1">
                  {(
                    [
                      ["company", "Company Consolidated"],
                      ["zone", "Zone-Wise"],
                      ["entity", "Store / Party-Wise"],
                    ] as const
                  ).map(([k, lbl]) => (
                    <Button
                      key={k}
                      size="sm"
                      variant={catLevel === k ? "default" : "ghost"}
                      className="h-7 px-3 text-xs"
                      onClick={() => setCatLevel(k)}
                    >
                      {lbl}
                    </Button>
                  ))}
                </div>
                <Badge variant="secondary">
                  {hasGlobalFilter
                    ? `Filtered: ${zoneFilter !== "all" ? zoneFilter : "All Zones"} • ${catFilter !== "all" ? catFilter : "All Categories"}${selectedEntity ? ` • ${selectedEntity.name}` : ""}`
                    : `Scope: ${data?.isAllIndia ? "All India" : "Mapped Team & Stores"}`}
                </Badge>
              </div>

              {catChartData.length > 0 ? (
                <div className="mb-4 h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={catChartData}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                      <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => compactInr(Number(v)).replace("₹", "")} />
                      <Tooltip formatter={(val) => inr(Number(val ?? 0))} />
                      <Bar dataKey="totalMrpValue" name="MRP Sales" radius={[6, 6, 0, 0]}>
                        {catChartData.map((_, idx) => (
                          <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="mb-4 rounded-xl border border-dashed border-border/70 py-8 text-center text-xs text-muted-foreground">
                  Selected filter combination me is period me koi category sale record nahi mila.
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                      <th className="px-2 py-2">Category</th>
                      {catLevel !== "company" ? <th className="px-2 py-2">Zone</th> : null}
                      {catLevel === "entity" ? <th className="px-2 py-2">Store / Party</th> : null}
                      <th className="px-2 py-2 text-right">SKUs</th>
                      <th className="px-2 py-2 text-right">BA Qty</th>
                      <th className="px-2 py-2 text-right">BA MRP Sales</th>
                      <th className="px-2 py-2 text-right">Trade Qty</th>
                      <th className="px-2 py-2 text-right">Trade MRP Sales</th>
                      <th className="px-2 py-2 text-right">Total MRP Sales</th>
                      <th className="px-2 py-2 text-right">Contribution %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {filteredCatRows.slice(0, 200).map((c, i) => (
                      <tr key={`${c.category}-${c.zone ?? ""}-${c.entityId ?? ""}-${i}`}>
                        <td className="px-2 py-2 font-medium">{c.category}</td>
                        {catLevel !== "company" ? <td className="px-2 py-2 text-xs">{c.zone ?? "—"}</td> : null}
                        {catLevel === "entity" ? (
                          <td className="px-2 py-2 text-xs">
                            {c.entityName ?? "—"} {c.state ? `(${c.state})` : ""}
                          </td>
                        ) : null}
                        <td className="px-2 py-2 text-right text-xs">{c.skuCount}</td>
                        <td className="px-2 py-2 text-right text-xs">{c.baQty}</td>
                        <td className="px-2 py-2 text-right font-medium">{inr(c.baMrpValue)}</td>
                        <td className="px-2 py-2 text-right text-xs">{c.orderQty}</td>
                        <td className="px-2 py-2 text-right text-xs">{inr(c.orderMrpValue)}</td>
                        <td className="px-2 py-2 text-right font-semibold text-success">{inr(c.totalMrpValue)}</td>
                        <td className="min-w-[110px] px-2 py-2 text-right text-xs">
                          <span className="font-semibold">{c.sharePct}%</span>
                          <Progress value={Math.min(100, c.sharePct)} className="mt-1 h-1" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          </TabsContent>

          {/* TAB 2: SKU PERFORMANCE & % CONTRIBUTION */}
          <TabsContent value="sku">
            <Section title={`SKU-Wise Performance, Shades, MRP & % Contribution (${filteredSkus.length})`}>
              <div className="mb-3 flex flex-wrap gap-1.5">
                {(
                  [
                    ["all", "All SKUs"],
                    ["selling", "Active Selling (>0)"],
                    ["zero", "Zero Sale / Focus SKUs"],
                  ] as const
                ).map(([k, lbl]) => (
                  <Button
                    key={k}
                    size="sm"
                    variant={skuFilterMode === k ? "default" : "outline"}
                    className="h-7 px-2.5 text-xs"
                    onClick={() => setSkuFilterMode(k)}
                  >
                    {lbl}
                  </Button>
                ))}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                      <th className="px-2 py-2">SKU Code &amp; Product</th>
                      <th className="px-2 py-2">Category</th>
                      <th className="px-2 py-2">Shade / Barcode</th>
                      <th className="px-2 py-2 text-right">MRP</th>
                      <th className="px-2 py-2 text-right">Units Sold</th>
                      <th className="px-2 py-2 text-right">MRP Sales</th>
                      <th className="px-2 py-2 text-right">Actual Sales</th>
                      <th className="px-2 py-2 text-right">Stores</th>
                      <th className="px-2 py-2 text-right">Contribution %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {filteredSkus.map((s) => (
                      <tr key={s.id}>
                        <td className="px-2 py-2">
                          <p className="font-medium">{s.name}</p>
                          <p className="text-[11px] text-muted-foreground">{s.sku}</p>
                        </td>
                        <td className="px-2 py-2 text-xs">{s.category}</td>
                        <td className="px-2 py-2 text-xs">
                          <p>
                            {s.shadeNumber ? `#${s.shadeNumber}` : "—"}{" "}
                            {s.shadeName ? `· ${s.shadeName}` : ""}
                          </p>
                          {s.barcode ? (
                            <p className="text-[10px] text-muted-foreground">{s.barcode}</p>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-right text-xs font-medium">
                          {inr(s.mrp)}
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-right font-medium">
                          {s.totalQty}
                          {s.secondaryQty > 0 ? (
                            <span className="block text-[10px] text-muted-foreground">
                              {s.baQty} BA + {s.secondaryQty} Ord
                            </span>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-right font-semibold text-success">
                          {inr(s.totalMrpValue)}
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-right text-xs">
                          {inr(s.totalActualValue)}
                        </td>
                        <td className="px-2 py-2 text-right text-xs">{s.activeStoresCount}</td>
                        <td className="min-w-[115px] px-2 py-2 text-right text-xs">
                          <span className="font-semibold">{s.contributionPct}%</span>
                          <Progress value={Math.min(100, s.contributionPct * 4)} className="mt-1 h-1" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          </TabsContent>

          {/* TAB 3: OPENING / PURCHASE / SALES / CLOSING STOCK */}
          <TabsContent value="movement">
            <Section title={`Opening, Purchase, Sales & Closing Stock Movement — Qty & MRP (${filteredMovements.length})`}>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1 rounded-xl border border-border/60 p-1">
                    <Button
                      size="sm"
                      variant={stockScope === "ba" ? "default" : "ghost"}
                      className="h-7 px-3 text-xs"
                      onClick={() => setStockScope("ba")}
                    >
                      BA Stores (Exact Ledger)
                    </Button>
                    <Button
                      size="sm"
                      variant={stockScope === "party" ? "default" : "ghost"}
                      className="h-7 px-3 text-xs"
                      onClick={() => setStockScope("party")}
                    >
                      Distributors / CSA / Depot
                    </Button>
                  </div>

                  <div className="flex items-center gap-1 rounded-xl border border-border/60 p-1">
                    <Button
                      size="sm"
                      variant={stockView === "consolidated" ? "default" : "ghost"}
                      className="h-7 px-3 text-xs"
                      onClick={() => setStockView("consolidated")}
                    >
                      All Consolidated
                    </Button>
                    <Button
                      size="sm"
                      variant={stockView === "entity" ? "default" : "ghost"}
                      className="h-7 px-3 text-xs"
                      onClick={() => setStockView("entity")}
                    >
                      Store / Party Breakdown
                    </Button>
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                      {stockView === "entity" ? <th className="px-2 py-2">Store / Party</th> : null}
                      <th className="px-2 py-2">SKU / Product &amp; Shade</th>
                      <th className="px-2 py-2 text-right">MRP</th>
                      <th className="px-2 py-2 text-right">Opening (Qty / MRP)</th>
                      <th className="px-2 py-2 text-right">Purchase / Recv</th>
                      <th className="px-2 py-2 text-right">Sales</th>
                      <th className="px-2 py-2 text-right">Closing (Qty / MRP)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {filteredMovements.length === 0 ? (
                      <tr>
                        <td colSpan={stockView === "entity" ? 7 : 6} className="px-2 py-8 text-center text-xs text-muted-foreground">
                          Is filter ya scope me koi stock movement entry nahi mili. Store / Category filter change karke check karein.
                        </td>
                      </tr>
                    ) : null}
                    {filteredMovements.slice(0, 300).map((m, idx) => {
                      const eRow = m as { entityId?: string; entityName?: string; city?: string };
                      return (
                        <tr key={`${m.id}-${eRow.entityId ?? "c"}-${idx}`}>
                          {stockView === "entity" ? (
                            <td className="px-2 py-2 text-xs">
                              <p className="font-medium">{eRow.entityName}</p>
                              <p className="text-[10px] text-muted-foreground">{eRow.city}</p>
                            </td>
                          ) : null}
                          <td className="px-2 py-2">
                            <p className="font-medium">{m.name}</p>
                            <p className="text-[11px] text-muted-foreground">
                              {m.sku} · {m.category}
                              {m.shadeNumber ? ` · #${m.shadeNumber}` : ""}
                              {m.shadeName ? ` ${m.shadeName}` : ""}
                            </p>
                          </td>
                          <td className="whitespace-nowrap px-2 py-2 text-right text-xs">{inr(m.mrp)}</td>
                          <td className="whitespace-nowrap px-2 py-2 text-right text-xs">
                            <span className="font-semibold">{m.openingQty}</span>
                            <span className="block text-[10px] text-muted-foreground">{inr(m.openingMrp)}</span>
                          </td>
                          <td className="whitespace-nowrap px-2 py-2 text-right text-xs text-primary">
                            <span className="font-semibold">+{m.purchaseQty}</span>
                            <span className="block text-[10px] text-muted-foreground">{inr(m.purchaseMrp)}</span>
                          </td>
                          <td className="whitespace-nowrap px-2 py-2 text-right text-xs text-success">
                            <span className="font-semibold">-{m.salesQty}</span>
                            <span className="block text-[10px] text-muted-foreground">{inr(m.salesMrp)}</span>
                          </td>
                          <td className="whitespace-nowrap px-2 py-2 text-right text-xs">
                            <span className="font-bold">{m.closingQty}</span>
                            <span className="block text-[10px] text-muted-foreground">{inr(m.closingMrp)}</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Section>
          </TabsContent>

          {/* TAB 4: STORE & PARTY SCORECARD */}
          <TabsContent value="stores">
            <Section title={`Store-Wise & Party-Wise Summary (${filteredEntities.length})`}>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                      <th className="px-2 py-2">Store / Party</th>
                      <th className="px-2 py-2">Type</th>
                      <th className="px-2 py-2">Zone / State / City</th>
                      <th className="px-2 py-2">Distributor</th>
                      <th className="px-2 py-2 text-right">BA Sale (Qty / MRP)</th>
                      <th className="px-2 py-2 text-right">Trade Sale (Qty / MRP)</th>
                      <th className="px-2 py-2 text-right">Closing Stock (Qty / MRP)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {filteredEntities.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-2 py-8 text-center text-xs text-muted-foreground">
                          Selected Zone / Category / Store filter me koi store ya party record nahi mila.
                        </td>
                      </tr>
                    ) : null}
                    {filteredEntities.slice(0, 300).map((e) => (
                      <tr
                        key={`${e.kind}-${e.id}`}
                        className="cursor-pointer hover:bg-muted/40"
                        onClick={() => {
                          setEntityFilter(e.id);
                          setStockScope(e.kind === "store" ? "ba" : "party");
                          setStockView("entity");
                          setSubTab("movement");
                        }}
                      >
                        <td className="px-2 py-2 font-medium">{e.name}</td>
                        <td className="px-2 py-2 text-xs">
                          <Badge variant={e.kind === "store" ? "secondary" : "outline"}>{e.subType}</Badge>
                        </td>
                        <td className="px-2 py-2 text-xs text-muted-foreground">
                          {e.zone} · {e.state} · {e.city}
                        </td>
                        <td className="px-2 py-2 text-xs">{e.distributorName}</td>
                        <td className="whitespace-nowrap px-2 py-2 text-right text-xs">
                          <span className="font-semibold text-success">{e.baQty} pcs</span>
                          <span className="block text-[10px] text-muted-foreground">{inr(e.baMrpValue)}</span>
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-right text-xs">
                          <span className="font-medium">{e.orderQty} pcs</span>
                          <span className="block text-[10px] text-muted-foreground">{inr(e.orderMrpValue)}</span>
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-right text-xs">
                          <span className="font-semibold">{e.closingStockQty} pcs</span>
                          <span className="block text-[10px] text-muted-foreground">{inr(e.closingStockMrp)}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          </TabsContent>

          {/* TAB 5: SALE SKU DATE WISE PREVIEW */}
          <TabsContent value="datewise">
            <Section
              title={`SaleSKUDateWise Preview (${filteredSaleRows.length} rows)`}
              action={
                <Button size="sm" onClick={exportFullExcel}>
                  <FileSpreadsheet className="mr-1 size-3.5" /> Download Full Excel
                </Button>
              }
            >
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border/60 text-left uppercase text-muted-foreground">
                      <th className="px-2 py-2">Date</th>
                      <th className="px-2 py-2">Emp (Zone / Head)</th>
                      <th className="px-2 py-2">Store / Client &amp; Dist</th>
                      <th className="px-2 py-2">Category</th>
                      <th className="px-2 py-2">Unique Code / Shade / Barcode</th>
                      <th className="px-2 py-2 text-right">MRP</th>
                      <th className="px-2 py-2 text-right">Qty</th>
                      <th className="px-2 py-2 text-right">Sale Amt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {filteredSaleRows.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-2 py-8 text-center text-xs text-muted-foreground">
                          Selected filter / date range me koi invoice / BA sale entry nahi mili.
                        </td>
                      </tr>
                    ) : null}
                    {filteredSaleRows.slice(0, 200).map((r, i) => (
                      <tr key={`${r.saleId}-${r.uniqueCode}-${i}`}>
                        <td className="whitespace-nowrap px-2 py-1.5">{fmtShortDate(r.saleDate)}</td>
                        <td className="px-2 py-1.5">
                          <p className="font-medium">{r.empName}</p>
                          <p className="text-[10px] text-muted-foreground">
                            {r.empZone} · {r.empState} · Head: {r.headName}
                          </p>
                        </td>
                        <td className="px-2 py-1.5">
                          <p className="font-medium">{r.clientName}</p>
                          <p className="text-[10px] text-muted-foreground">
                            {r.clientCity} · Dist: {r.distributorName}
                          </p>
                        </td>
                        <td className="px-2 py-1.5">{r.category}</td>
                        <td className="px-2 py-1.5">
                          <p className="font-medium">{r.variantName}</p>
                          <p className="text-[10px] text-muted-foreground">
                            {r.uniqueCode}
                            {r.shadeNumber ? ` · #${r.shadeNumber}` : ""}
                            {r.barcode ? ` · ${r.barcode}` : ""}
                          </p>
                        </td>
                        <td className="px-2 py-1.5 text-right">{inr(r.productMrp)}</td>
                        <td className="px-2 py-1.5 text-right font-semibold">{r.saleQty}</td>
                        <td className="px-2 py-1.5 text-right font-semibold text-success">{inr(r.saleAmount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
