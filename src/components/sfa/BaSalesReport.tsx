import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  getScopedBaSalesReport,
  type BaScorecardRow,
  type CatalogProductItem,
} from "@/lib/ba-sales-report.functions";
import { useMe, roleLabel, type AppRole } from "@/hooks/useAuth";
import { Section, StatCard } from "@/components/sfa/Shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { downloadReportExcel, downloadReportPdf, rs } from "@/lib/report-pdf";
import { compactInr, inr } from "@/lib/sfa";
import {
  AlertTriangle,
  Copy,
  Download,
  FileSpreadsheet,
  Package,
  Search,
  TrendingUp,
} from "lucide-react";

const todayIso = () => new Date().toISOString().slice(0, 10);
const monthStartIso = () => new Date().toISOString().slice(0, 8) + "01";
const daysAgoIso = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
};
const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN") : "—";

type BaFilterMode = "all" | "selling" | "zero" | "below50" | "incentive90";
type ProductFilterMode = "all" | "selling" | "zero" | "stuck";

export function BaSalesReport({
  from,
  to,
  onDateRangeChange,
}: {
  from: string;
  to: string;
  onDateRangeChange?: (nextFrom: string, nextTo: string) => void;
}) {
  const { data: me } = useMe();
  const fetchBaReport = useServerFn(getScopedBaSalesReport);

  const [viewMode, setViewMode] = useState<"ba" | "product">("ba");
  const [search, setSearch] = useState("");
  const [baFilter, setBaFilter] = useState<BaFilterMode>("all");
  const [prodFilter, setProdFilter] = useState<ProductFilterMode>("all");
  const [catFilter, setCatFilter] = useState<string>("all");
  const [selectedBa, setSelectedBa] = useState<BaScorecardRow | null>(null);
  const [dialogSearch, setDialogSearch] = useState("");
  const [dialogCat, setDialogCat] = useState("all");

  const { data, isLoading, error } = useQuery({
    queryKey: ["scoped-ba-sales-report", me?.profile?.id ?? null, from, to],
    enabled: !!me?.profile?.id,
    queryFn: () => fetchBaReport({ data: { from, to } }),
  });

  const bas = data?.bas ?? [];
  const productMatrix = data?.productMatrix ?? [];
  const catalogProducts = data?.catalogProducts ?? [];

  const categories = useMemo(
    () => Array.from(new Set(catalogProducts.map((p) => p.category))).sort(),
    [catalogProducts],
  );

  const topBa = useMemo(
    () => (bas.length && bas[0]!.periodAmount > 0 ? bas[0]! : null),
    [bas],
  );

  const topProduct = useMemo(
    () =>
      productMatrix.length && productMatrix[0]!.totalSalesAmount > 0
        ? productMatrix[0]!
        : null,
    [productMatrix],
  );

  const baFilterCounts = useMemo(() => {
    let selling = 0;
    let zero = 0;
    let below50 = 0;
    let incentive90 = 0;
    for (const b of bas) {
      if (b.periodAmount > 0) selling++;
      else zero++;
      if (b.monthlyTarget > 0 && b.achievementPct < 50) below50++;
      if (b.achievementPct >= 90) incentive90++;
    }
    return { all: bas.length, selling, zero, below50, incentive90 };
  }, [bas]);

  const filteredBas = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bas.filter((b) => {
      if (baFilter === "selling" && b.periodAmount <= 0) return false;
      if (baFilter === "zero" && b.periodAmount > 0) return false;
      if (baFilter === "below50" && !(b.monthlyTarget > 0 && b.achievementPct < 50)) return false;
      if (baFilter === "incentive90" && b.achievementPct < 90) return false;
      if (!q) return true;
      return [
        b.baName,
        b.outletName,
        b.city,
        b.distributorName,
        b.reportsToName,
        b.phone,
        b.linkSource,
      ].some((v) => v.toLowerCase().includes(q));
    });
  }, [bas, search, baFilter]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return productMatrix.filter((p) => {
      if (prodFilter === "selling" && p.totalQtySold <= 0) return false;
      if (prodFilter === "zero" && p.totalQtySold > 0) return false;
      if (prodFilter === "stuck" && !(p.totalCounterStock > 0 && p.totalQtySold === 0)) {
        return false;
      }
      if (catFilter !== "all" && p.category !== catFilter) return false;
      if (!q) return true;
      return [p.name, p.sku, p.category].some((v) => v.toLowerCase().includes(q));
    });
  }, [productMatrix, search, prodFilter, catFilter]);

  const selectedCatalogGap = useMemo<CatalogProductItem[]>(() => {
    if (!selectedBa) return [];
    const soldSet = new Set(selectedBa.soldProducts.map((p) => p.productId));
    const q = dialogSearch.trim().toLowerCase();
    return catalogProducts.filter((pr) => {
      if (soldSet.has(pr.id)) return false;
      if (dialogCat !== "all" && pr.category !== dialogCat) return false;
      if (!q) return true;
      return [pr.name, pr.sku, pr.category].some((v) => v.toLowerCase().includes(q));
    });
  }, [selectedBa, catalogProducts, dialogSearch, dialogCat]);

  const buildReportExportData = () => {
    const mgrName = me?.profile?.full_name || "Manager";
    const mgrRole = roleLabel[(me?.role ?? "bde") as AppRole] ?? me?.role ?? "Manager";
    const periodLabel = from === to ? fmtDate(from) : `${fmtDate(from)} → ${fmtDate(to)}`;
    return {
      fileName: `ba-sales-report-${from}-to-${to}.pdf`,
      title: `BA Sales & Product Report (${mgrName})`,
      subtitle: `${mgrRole} • Period: ${periodLabel}`,
      meta: [
        `Mapped BAs: ${data?.totalMappedBas ?? 0} (Selling: ${data?.activeSellingBas ?? 0}, Zero Sale: ${data?.zeroSaleBas ?? 0})`,
        `Total Counter Sale: ${rs(data?.totalPeriodAmount ?? 0)} (${data?.totalPeriodQty ?? 0} pcs)`,
        `Monthly Target: ${rs(data?.totalMonthlyTarget ?? 0)} • Overall Achievement: ${data?.overallAchievementPct ?? 0}% • Est. Incentive: ${rs(data?.totalIncentiveAmount ?? 0)}`,
      ],
      tables: [
        {
          title: "BA Summary",
          head: [
            "BA Name",
            "Outlet / City",
            "Distributor",
            "Monthly Target",
            "Sale (Rs.)",
            "Pcs",
            "Ach %",
            "Incentive",
            "Present",
          ],
          align: [
            "left",
            "left",
            "left",
            "right",
            "right",
            "right",
            "right",
            "right",
            "right",
          ] as ("left" | "right")[],
          rows: filteredBas.map((b) => [
            b.baName,
            `${b.outletName} (${b.city})`,
            b.distributorName,
            rs(b.monthlyTarget),
            rs(b.periodAmount),
            String(b.periodQty),
            b.monthlyTarget > 0 ? `${b.achievementPct}%` : "—",
            b.incentiveAmount > 0 ? rs(b.incentiveAmount) : "Rs. 0",
            String(b.presentDays),
          ]),
        },
        {
          title: "Product Breakdown",
          head: [
            "Product",
            "Category",
            "SKU",
            "BAs Sold",
            "Qty Sold",
            "Sales (Rs.)",
            "Counter Stock",
          ],
          align: ["left", "left", "left", "right", "right", "right", "right"] as (
            | "left"
            | "right"
          )[],
          rows: productMatrix.map((p) => [
            p.name,
            p.category,
            p.sku,
            `${p.basSoldCount}/${p.totalBas}`,
            String(p.totalQtySold),
            rs(p.totalSalesAmount),
            String(p.totalCounterStock),
          ]),
        },
      ],
    };
  };

  const handleExportPdf = () =>
    downloadReportPdf(buildReportExportData()).catch((e: Error) => toast.error(e.message));

  const handleExportExcel = () =>
    downloadReportExcel(buildReportExportData()).catch((e: Error) => toast.error(e.message));

  const handleCopyWhatsApp = async () => {
    const mgrName = me?.profile?.full_name || "Team Lead";
    const mgrRole = roleLabel[(me?.role ?? "bde") as AppRole] ?? me?.role ?? "";
    const periodLabel = from === to ? fmtDate(from) : `${fmtDate(from)} to ${fmtDate(to)}`;
    const lines: string[] = [
      `*POPPiK BA Sales Report*`,
      `By: ${mgrName}${mgrRole ? ` (${mgrRole})` : ""}`,
      `Period: ${periodLabel}`,
      ``,
      `*Summary:*`,
      `• Mapped BAs: ${data?.totalMappedBas ?? 0} (Selling: ${data?.activeSellingBas ?? 0} | Zero Sale: ${data?.zeroSaleBas ?? 0})`,
      `• Total Sale: ${inr(data?.totalPeriodAmount ?? 0)} (${data?.totalPeriodQty ?? 0} pcs)`,
      `• Monthly Target: ${inr(data?.totalMonthlyTarget ?? 0)} (${data?.overallAchievementPct ?? 0}%)`,
      `• Est. BA Incentive: ${inr(data?.totalIncentiveAmount ?? 0)}`,
    ];

    const topSell = bas.filter((b) => b.periodAmount > 0).slice(0, 5);
    if (topSell.length) {
      lines.push(``, `*Top Performing BAs:*`);
      topSell.forEach((b, i) => {
        lines.push(
          `${i + 1}. ${b.baName} (${b.outletName}) — ${inr(b.periodAmount)} / ${b.periodQty} pcs${b.monthlyTarget > 0 ? ` (${b.achievementPct}%)` : ""}`,
        );
      });
    }

    const zeroList = bas.filter((b) => b.periodAmount === 0);
    if (zeroList.length) {
      lines.push(``, `*Zero-Sale BAs (${zeroList.length}):*`);
      zeroList.slice(0, 10).forEach((b) => {
        lines.push(`• ${b.baName} (${b.outletName}, ${b.city}) — Stock: ${b.stockQtyTotal} pcs`);
      });
      if (zeroList.length > 10) {
        lines.push(`...aur ${zeroList.length - 10} more`);
      }
    }

    const topSkus = productMatrix.filter((p) => p.totalQtySold > 0).slice(0, 5);
    if (topSkus.length) {
      lines.push(``, `*Top Products:*`);
      topSkus.forEach((p, i) => {
        lines.push(`${i + 1}. ${p.name} — ${p.totalQtySold} pcs (${inr(p.totalSalesAmount)})`);
      });
    }

    const text = lines.join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast.success("WhatsApp summary copy ho gayi — ab WhatsApp par paste karein");
    } catch {
      toast.error("Clipboard copy blocked — browser permissions check karein");
    }
  };

  const today = todayIso();
  const thisMonth = monthStartIso();
  const last7 = daysAgoIso(6);

  return (
    <div className="space-y-4">
      {onDateRangeChange ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/60 bg-muted/20 p-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="px-1 text-xs font-medium text-muted-foreground">Quick Range:</span>
            <Button
              size="sm"
              variant={from === thisMonth && to === today ? "default" : "outline"}
              className="h-7 px-2.5 text-xs"
              onClick={() => onDateRangeChange(thisMonth, today)}
            >
              This Month
            </Button>
            <Button
              size="sm"
              variant={from === today && to === today ? "default" : "outline"}
              className="h-7 px-2.5 text-xs"
              onClick={() => onDateRangeChange(today, today)}
            >
              Today
            </Button>
            <Button
              size="sm"
              variant={from === last7 && to === today ? "default" : "outline"}
              className="h-7 px-2.5 text-xs"
              onClick={() => onDateRangeChange(last7, today)}
            >
              Last 7 Days
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Sirf aapke reporting team aur assigned distributor outlets ki BAs visible hain
          </p>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          label="Mapped BAs"
          value={String(data?.totalMappedBas ?? 0)}
          tone="primary"
          hint={`${data?.activeSellingBas ?? 0} selling • ${data?.zeroSaleBas ?? 0} zero sale`}
        />
        <StatCard
          label={data?.isSingleDay ? "Today Counter Sale" : "Period Counter Sale"}
          value={compactInr(data?.totalPeriodAmount ?? 0)}
          tone="success"
          hint={`${data?.totalPeriodQty ?? 0} units sold`}
        />
        <StatCard
          label="Monthly Target vs Ach"
          value={`${data?.overallAchievementPct ?? 0}%`}
          tone={
            (data?.overallAchievementPct ?? 0) >= 90
              ? "success"
              : (data?.overallAchievementPct ?? 0) >= 50
                ? "warning"
                : "danger"
          }
          hint={`${compactInr(data?.isSingleDay ? (data?.totalMonthAmount ?? 0) : (data?.totalPeriodAmount ?? 0))} / ${compactInr(data?.totalMonthlyTarget ?? 0)}`}
        />
        <StatCard
          label="Top Selling BA"
          value={topBa ? compactInr(topBa.periodAmount) : "—"}
          tone="primary"
          hint={topBa ? `${topBa.baName} (${topBa.outletName})` : "No BA sales yet"}
        />
        <StatCard
          label="Top Product"
          value={topProduct ? `${topProduct.totalQtySold} pcs` : "—"}
          tone="warning"
          hint={topProduct ? `${topProduct.name} • ${compactInr(topProduct.totalSalesAmount)}` : "No SKU sold"}
        />
      </div>

      <Section
        title={
          viewMode === "ba"
            ? `BA Sales Scorecard (${filteredBas.length})`
            : `Product-wise Sales Matrix (${filteredProducts.length})`
        }
        action={
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="outline" onClick={handleCopyWhatsApp} disabled={!bas.length}>
              <Copy className="mr-1 size-3.5" /> WhatsApp Summary
            </Button>
            <Button size="sm" variant="outline" onClick={handleExportExcel} disabled={!bas.length}>
              <FileSpreadsheet className="mr-1 size-3.5" /> Excel
            </Button>
            <Button size="sm" variant="outline" onClick={handleExportPdf} disabled={!bas.length}>
              <Download className="mr-1 size-3.5" /> PDF
            </Button>
          </div>
        }
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 rounded-xl border border-border/60 p-1">
            <Button
              size="sm"
              variant={viewMode === "ba" ? "default" : "ghost"}
              className="h-7 px-3 text-xs"
              onClick={() => {
                setViewMode("ba");
                setSearch("");
              }}
            >
              <TrendingUp className="mr-1 size-3.5" /> BA-wise View ({bas.length})
            </Button>
            <Button
              size="sm"
              variant={viewMode === "product" ? "default" : "ghost"}
              className="h-7 px-3 text-xs"
              onClick={() => {
                setViewMode("product");
                setSearch("");
              }}
            >
              <Package className="mr-1 size-3.5" /> Product-wise Matrix ({productMatrix.length})
            </Button>
          </div>

          <div className="relative min-w-[230px] flex-1 max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
            <Input
              className="h-8 pl-8 text-xs"
              placeholder={
                viewMode === "ba"
                  ? "Search BA, outlet, city, distributor…"
                  : "Search product name, SKU, category…"
              }
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        {viewMode === "ba" ? (
          <div className="mb-3 flex flex-wrap items-center gap-1.5">
            {(
              [
                ["all", `All (${baFilterCounts.all})`],
                ["selling", `Selling (${baFilterCounts.selling})`],
                ["zero", `Zero Sale (${baFilterCounts.zero})`],
                ["below50", `Below 50% (${baFilterCounts.below50})`],
                ["incentive90", `90%+ Incentive (${baFilterCounts.incentive90})`],
              ] as [BaFilterMode, string][]
            ).map(([k, lbl]) => (
              <Button
                key={k}
                size="sm"
                variant={baFilter === k ? "default" : "outline"}
                className="h-7 px-2.5 text-xs"
                onClick={() => setBaFilter(k)}
              >
                {lbl}
              </Button>
            ))}
          </div>
        ) : (
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {(
              [
                ["all", "All SKUs"],
                ["selling", "Moving (>0 Sold)"],
                ["zero", "Zero Sale SKUs"],
                ["stuck", "Stock Stuck (Stock > 0, 0 Sale)"],
              ] as [ProductFilterMode, string][]
            ).map(([k, lbl]) => (
              <Button
                key={k}
                size="sm"
                variant={prodFilter === k ? "default" : "outline"}
                className="h-7 px-2.5 text-xs"
                onClick={() => setProdFilter(k)}
              >
                {lbl}
              </Button>
            ))}
            <Select value={catFilter} onValueChange={setCatFilter}>
              <SelectTrigger className="h-7 w-[170px] text-xs">
                <SelectValue placeholder="All Categories" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Categories</SelectItem>
                {categories.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {isLoading ? (
          <p className="py-6 text-sm text-muted-foreground">Loading BA sales & product data…</p>
        ) : error ? (
          <p className="py-4 text-sm text-destructive">
            Error loading BA sales report: {(error as Error).message}
          </p>
        ) : viewMode === "ba" ? (
          filteredBas.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border/70 p-6 text-center text-sm text-muted-foreground">
              {bas.length === 0
                ? "Abhi aapke under koi BA (reports_to ya assigned distributor outlet) mapped nahi hai."
                : "Is filter me koi BA match nahi hui."}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                    <th className="px-2 py-2 font-medium">BA / Outlet</th>
                    <th className="px-2 py-2 font-medium">Mapping</th>
                    <th className="px-2 py-2 text-right font-medium">Target (M / D)</th>
                    <th className="px-2 py-2 text-right font-medium">Actual Sale</th>
                    <th className="px-2 py-2 font-medium">Achievement</th>
                    <th className="px-2 py-2 text-right font-medium">Incentive</th>
                    <th className="px-2 py-2 text-right font-medium">SKUs / Stuck</th>
                    <th className="px-2 py-2 text-right font-medium">Present</th>
                    <th className="px-2 py-2 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {filteredBas.map((b) => (
                    <tr
                      key={b.baId}
                      className="cursor-pointer hover:bg-muted/40"
                      onClick={() => {
                        setSelectedBa(b);
                        setDialogSearch("");
                        setDialogCat("all");
                      }}
                    >
                      <td className="px-2 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium">{b.baName}</span>
                          {b.isInactive ? (
                            <Badge variant="destructive" className="text-[10px]">
                              Inactive
                            </Badge>
                          ) : null}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {b.outletName} · {b.city}
                        </p>
                      </td>
                      <td className="px-2 py-2.5">
                        <p className="text-xs font-medium">{b.distributorName}</p>
                        <p className="text-[11px] text-muted-foreground">
                          Reports to: {b.reportsToName} · {b.linkSource}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right text-xs">
                        <p className="font-medium">{b.monthlyTarget > 0 ? inr(b.monthlyTarget) : "No Target"}</p>
                        <p className="text-muted-foreground">
                          Daily: {b.dailyTarget > 0 ? inr(b.dailyTarget) : "—"}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right">
                        <p
                          className={`font-semibold ${
                            b.periodAmount === 0 ? "text-destructive" : "text-success"
                          }`}
                        >
                          {inr(b.periodAmount)}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {b.periodQty} pcs
                          {data?.isSingleDay && b.monthAmount !== b.periodAmount
                            ? ` · MTD ${compactInr(b.monthAmount)}`
                            : ""}
                        </p>
                      </td>
                      <td className="min-w-[130px] px-2 py-2.5">
                        {b.monthlyTarget > 0 ? (
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium">{b.achievementPct}%</span>
                              {data?.isSingleDay && b.dailyTarget > 0 ? (
                                <span className="text-[10px] text-muted-foreground">
                                  Day {b.dailyAchievementPct}%
                                </span>
                              ) : null}
                            </div>
                            <Progress value={Math.min(100, b.achievementPct)} className="h-1.5" />
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right">
                        {b.incentiveAmount > 0 ? (
                          <Badge variant="default" className="text-xs">
                            {inr(b.incentiveAmount)}
                          </Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">₹0</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right text-xs">
                        <span className="font-medium">{b.soldCount} sold</span>
                        {b.stuckCount > 0 ? (
                          <span className="ml-1.5 text-warning">· {b.stuckCount} stuck</span>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right text-xs font-medium">
                        {b.presentDays}d
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2.5 text-xs"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedBa(b);
                            setDialogSearch("");
                            setDialogCat("all");
                          }}
                        >
                          View Products
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : filteredProducts.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">Is filter me koi product nahi mila.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                  <th className="px-2 py-2 font-medium">Product / SKU</th>
                  <th className="px-2 py-2 font-medium">Category</th>
                  <th className="px-2 py-2 text-right font-medium">BAs Sold</th>
                  <th className="px-2 py-2 text-right font-medium">Qty Sold</th>
                  <th className="px-2 py-2 text-right font-medium">Total Sale</th>
                  <th className="px-2 py-2 text-right font-medium">Counter Stock</th>
                  <th className="px-2 py-2 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {filteredProducts.map((p) => (
                  <tr key={p.productId}>
                    <td className="px-2 py-2">
                      <p className="font-medium">{p.name}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {p.sku} · MRP {inr(p.mrp)}
                      </p>
                    </td>
                    <td className="px-2 py-2 text-xs">{p.category}</td>
                    <td className="px-2 py-2 text-right text-xs font-medium">
                      {p.basSoldCount} / {p.totalBas}
                    </td>
                    <td className="px-2 py-2 text-right font-medium">{p.totalQtySold}</td>
                    <td className="px-2 py-2 text-right font-semibold">
                      {inr(p.totalSalesAmount)}
                    </td>
                    <td className="px-2 py-2 text-right text-xs">{p.totalCounterStock} pcs</td>
                    <td className="px-2 py-2 text-right">
                      {p.totalQtySold > 0 ? (
                        <Badge variant="default" className="text-[10px]">
                          Selling
                        </Badge>
                      ) : p.totalCounterStock > 0 ? (
                        <Badge variant="secondary" className="text-[10px] text-warning">
                          Stock Stuck
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-[10px] text-muted-foreground">
                          0 Sale
                        </Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Dialog open={!!selectedBa} onOpenChange={(o) => (!o ? setSelectedBa(null) : null)}>
        <DialogContent className="max-h-[88vh] max-w-3xl overflow-y-auto">
          {selectedBa ? (
            <>
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center gap-2">
                  <span>{selectedBa.baName} — Product & Sales Drill-Down</span>
                  {selectedBa.incentiveAmount > 0 ? (
                    <Badge variant="default">Incentive {inr(selectedBa.incentiveAmount)}</Badge>
                  ) : null}
                </DialogTitle>
              </DialogHeader>

              <div className="grid grid-cols-2 gap-2 rounded-xl border border-border/60 bg-muted/30 p-3 text-xs sm:grid-cols-4">
                <div>
                  <p className="text-muted-foreground">Outlet & City</p>
                  <p className="font-medium">
                    {selectedBa.outletName} ({selectedBa.city})
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Distributor / Manager</p>
                  <p className="font-medium">
                    {selectedBa.distributorName} · {selectedBa.reportsToName}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Target / Achieved</p>
                  <p className="font-medium">
                    {inr(selectedBa.periodAmount)} /{" "}
                    {selectedBa.monthlyTarget > 0 ? inr(selectedBa.monthlyTarget) : "—"} (
                    {selectedBa.achievementPct}%)
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Attendance / Stock</p>
                  <p className="font-medium">
                    {selectedBa.presentDays} days · {selectedBa.stockQtyTotal} pcs held
                  </p>
                </div>
              </div>

              <Tabs defaultValue="sold" className="mt-2">
                <TabsList className="h-auto min-h-10 flex-wrap gap-1.5 p-1.5 overflow-visible">
                  <TabsTrigger value="sold">
                    Sold Products ({selectedBa.soldProducts.length})
                  </TabsTrigger>
                  <TabsTrigger value="stuck">
                    Stock Stuck / Unsold ({selectedBa.stuckProducts.length})
                  </TabsTrigger>
                  <TabsTrigger value="gap">
                    Catalog 0 Sale ({selectedCatalogGap.length})
                  </TabsTrigger>
                  <TabsTrigger value="days">Day Log ({selectedBa.dayLogs.length})</TabsTrigger>
                </TabsList>

                <TabsContent value="sold" className="mt-3">
                  {selectedBa.soldProducts.length === 0 ? (
                    <p className="py-4 text-sm text-muted-foreground">
                      Selected period me is BA ne koi product sell nahi kiya hai.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border/60 text-left uppercase text-muted-foreground">
                            <th className="px-2 py-2">Product</th>
                            <th className="px-2 py-2">Category</th>
                            <th className="px-2 py-2 text-right">Qty Sold</th>
                            <th className="px-2 py-2 text-right">Amount</th>
                            <th className="px-2 py-2 text-right">Counter Stock</th>
                            <th className="px-2 py-2 text-right">Last Sale</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/60">
                          {selectedBa.soldProducts.map((p) => (
                            <tr key={p.productId}>
                              <td className="px-2 py-2 font-medium">
                                {p.productName}
                                <span className="ml-1 text-[10px] text-muted-foreground">
                                  ({p.sku})
                                </span>
                              </td>
                              <td className="px-2 py-2">{p.category}</td>
                              <td className="px-2 py-2 text-right font-semibold">{p.qtySold}</td>
                              <td className="px-2 py-2 text-right font-semibold text-success">
                                {inr(p.amount)}
                              </td>
                              <td className="px-2 py-2 text-right">{p.currentStock} pcs</td>
                              <td className="px-2 py-2 text-right text-muted-foreground">
                                {fmtDate(p.lastSaleDate)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="stuck" className="mt-3">
                  {selectedBa.stuckProducts.length === 0 ? (
                    <p className="py-4 text-sm text-muted-foreground">
                      Counter par rakhe sabhi available products bik rahe hain (0 stuck alert).
                    </p>
                  ) : (
                    <div className="space-y-2">
                      <p className="flex items-center gap-1.5 text-xs text-warning">
                        <AlertTriangle className="size-3.5" />
                        Ye products BA ke counter stock me rakhe hain par selected period me 0 pcs bike:
                      </p>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b border-border/60 text-left uppercase text-muted-foreground">
                              <th className="px-2 py-2">Product</th>
                              <th className="px-2 py-2">Category</th>
                              <th className="px-2 py-2 text-right">Stock Available</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border/60">
                            {selectedBa.stuckProducts.map((p) => (
                              <tr key={p.productId}>
                                <td className="px-2 py-2 font-medium">
                                  {p.productName}{" "}
                                  <span className="text-[10px] text-muted-foreground">({p.sku})</span>
                                </td>
                                <td className="px-2 py-2">{p.category}</td>
                                <td className="px-2 py-2 text-right font-semibold text-warning">
                                  {p.currentStock} pcs
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="gap" className="mt-3 space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <Input
                      className="h-8 min-w-[180px] flex-1 text-xs"
                      placeholder="Search unsold catalog SKU…"
                      value={dialogSearch}
                      onChange={(e) => setDialogSearch(e.target.value)}
                    />
                    <Select value={dialogCat} onValueChange={setDialogCat}>
                      <SelectTrigger className="h-8 w-[170px] text-xs">
                        <SelectValue placeholder="Category" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Categories</SelectItem>
                        {categories.map((c) => (
                          <SelectItem key={c} value={c}>
                            {c}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="max-h-72 overflow-y-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border/60 text-left uppercase text-muted-foreground">
                          <th className="px-2 py-2">Product</th>
                          <th className="px-2 py-2">Category</th>
                          <th className="px-2 py-2 text-right">MRP</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {selectedCatalogGap.map((pr) => (
                          <tr key={pr.id}>
                            <td className="px-2 py-1.5 font-medium">
                              {pr.name}{" "}
                              <span className="text-[10px] text-muted-foreground">({pr.sku})</span>
                            </td>
                            <td className="px-2 py-1.5">{pr.category}</td>
                            <td className="px-2 py-1.5 text-right">{inr(pr.mrp)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </TabsContent>

                <TabsContent value="days" className="mt-3">
                  {selectedBa.dayLogs.length === 0 ? (
                    <p className="py-4 text-sm text-muted-foreground">No sales entries in this period.</p>
                  ) : (
                    <div className="space-y-2">
                      {selectedBa.dayLogs.map((dl) => (
                        <div key={dl.saleDate} className="rounded-xl border border-border/60 p-2.5 text-xs">
                          <div className="flex items-center justify-between font-medium">
                            <span>{fmtDate(dl.saleDate)}</span>
                            <span>
                              {dl.qty} pcs · {inr(dl.amount)}
                            </span>
                          </div>
                          <div className="mt-1 space-y-0.5 text-[11px] text-muted-foreground">
                            {dl.items.map((it, idx) => (
                              <p key={idx}>
                                • {it.productName} × {it.qty} = {inr(it.amount)}
                              </p>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </TabsContent>
              </Tabs>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
