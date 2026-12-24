import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  getScopedMarketVisits,
  type ScopedVisitTimelineRow,
} from "@/lib/visit-tracking.functions";
import { useMe, roleLabel, type AppRole } from "@/hooks/useAuth";
import { Section, StatCard } from "@/components/sfa/Shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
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
import { downloadReportExcel, downloadReportPdf, rs } from "@/lib/report-pdf";
import { compactInr, inr } from "@/lib/sfa";
import {
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  MapPin,
  Search,
  Store,
  Users,
} from "lucide-react";

const fmtTime = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })
    : "—";

const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN") : "—";

const fmtDur = (mins: number | null | undefined) => {
  if (mins == null || mins <= 0) return "—";
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
};

const checkoutSourceHint: Record<ScopedVisitTimelineRow["checkoutSource"], string> = {
  exact: "Exact Out",
  gps_cluster: "GPS Stay",
  order_time: "Order Time",
  next_activity: "Next Visit",
  unrecorded: "",
};

type KindFilter = "all" | "productive" | "no_order" | "distributor" | "direct_order";

export function MarketVisitsReport({
  from,
  to,
}: {
  from: string;
  to: string;
}) {
  const { data: me } = useMe();
  const fetchVisits = useServerFn(getScopedMarketVisits);

  const [subView, setSubView] = useState<"timeline" | "salesmen">("timeline");
  const [search, setSearch] = useState("");
  const [salesmanFilter, setSalesmanFilter] = useState("all");
  const [stateFilter, setStateFilter] = useState("all");
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [selectedVisit, setSelectedVisit] = useState<ScopedVisitTimelineRow | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["scoped-market-visits", me?.profile?.id ?? null, from, to],
    enabled: !!me?.profile?.id,
    queryFn: () => fetchVisits({ data: { from, to } }),
  });

  const timeline = data?.timeline ?? [];
  const salesmanSummaries = data?.salesmanSummaries ?? [];

  const filteredTimeline = useMemo(() => {
    const q = search.trim().toLowerCase();
    return timeline.filter((r) => {
      if (salesmanFilter !== "all" && r.salesmanId !== salesmanFilter) return false;
      if (stateFilter !== "all" && r.state !== stateFilter) return false;
      if (kindFilter === "productive" && !r.productive) return false;
      if (kindFilter === "no_order" && (r.productive || r.kind !== "shop")) return false;
      if (kindFilter === "distributor" && r.kind !== "distributor") return false;
      if (kindFilter === "direct_order" && r.kind !== "direct_order") return false;
      if (!q) return true;
      return [
        r.partyName,
        r.salesmanName,
        r.city,
        r.state,
        r.distributorName,
        r.notes,
        ...r.orders.map((o) => o.orderNo),
      ].some((v) => v.toLowerCase().includes(q));
    });
  }, [timeline, search, salesmanFilter, stateFilter, kindFilter]);

  const filteredSalesmen = useMemo(() => {
    const q = search.trim().toLowerCase();
    return salesmanSummaries.filter((s) => {
      if (salesmanFilter !== "all" && s.salesmanId !== salesmanFilter) return false;
      if (stateFilter !== "all" && s.state !== stateFilter) return false;
      if (!q) return true;
      return [s.salesmanName, s.state, s.salesmanRole].some((v) =>
        v.toLowerCase().includes(q),
      );
    });
  }, [salesmanSummaries, search, salesmanFilter, stateFilter]);

  const buildExport = () => {
    const mgrName = me?.profile?.full_name || "Manager";
    return {
      fileName: `market-visits-${from}-to-${to}.pdf`,
      title: `Market Visit Tracking (${mgrName})`,
      subtitle: `${fmtDate(from)} → ${fmtDate(to)}${data?.isAllIndia ? " • All India Scope" : ""}`,
      meta: [
        `Total Visits: ${data?.totalVisits ?? 0} (Shop: ${data?.shopVisits ?? 0} | Dist/CSA: ${data?.distributorVisits ?? 0})`,
        `Productive Deals: ${data?.productiveVisits ?? 0} • Unique Shops: ${data?.uniqueOutlets ?? 0}`,
        `Total Secondary Sales: ${rs(data?.totalPeriodSales ?? 0)} • Collections: ${rs(data?.collectionsInPeriod ?? 0)}`,
      ],
      tables: [
        {
          title: "Shop Visit Timeline",
          head: [
            "Date",
            "Salesman",
            "Shop / Party",
            "City / State",
            "Shop In",
            "Shop Out",
            "Stay",
            "Deal / Orders",
            "Sales (Rs.)",
            "Collection (Rs.)",
          ],
          align: [
            "left",
            "left",
            "left",
            "left",
            "left",
            "left",
            "right",
            "left",
            "right",
            "right",
          ] as ("left" | "right")[],
          rows: filteredTimeline.map((r) => [
            fmtDate(r.workDate),
            r.salesmanName,
            r.partyName,
            `${r.city}${r.state !== "Unspecified" ? `, ${r.state}` : ""}`,
            fmtTime(r.checkedInAt),
            fmtTime(r.checkedOutAt),
            fmtDur(r.durationMinutes),
            r.orders.length
              ? r.orders.map((o) => o.orderNo).join(", ")
              : r.productive
                ? "Productive"
                : r.kind === "distributor"
                  ? "Dist/CSA Visit"
                  : "No Order",
            rs(r.salesAmount),
            rs(r.collectionAmount),
          ]),
        },
        {
          title: "Salesman Summary",
          head: [
            "Salesman",
            "Role",
            "Visits",
            "Productive",
            "Unique Shops",
            "Orders",
            "Sales (Rs.)",
            "Collection (Rs.)",
            "Avg Stay",
          ],
          align: [
            "left",
            "left",
            "right",
            "right",
            "right",
            "right",
            "right",
            "right",
            "right",
          ] as ("left" | "right")[],
          rows: filteredSalesmen.map((s) => [
            s.salesmanName,
            roleLabel[s.salesmanRole as AppRole] ?? s.salesmanRole.toUpperCase(),
            String(s.totalVisits),
            String(s.productiveVisits),
            String(s.uniqueShops),
            String(s.totalOrders),
            rs(s.salesAmount),
            rs(s.collectionAmount),
            fmtDur(s.avgDurationMinutes),
          ]),
        },
      ],
    };
  };

  const handleCopyWhatsApp = async () => {
    const lines: string[] = [
      `*POPPiK Market Visit Report*`,
      `Period: ${from === to ? fmtDate(from) : `${fmtDate(from)} to ${fmtDate(to)}`}`,
      ``,
      `• Total Visits: ${data?.totalVisits ?? 0} (${data?.productiveVisits ?? 0} Productive)`,
      `• Unique Outlets: ${data?.uniqueOutlets ?? 0}`,
      `• Secondary Sales: ${inr(data?.totalPeriodSales ?? 0)}`,
      `• Collections: ${inr(data?.collectionsInPeriod ?? 0)}`,
      `• Avg Stay/Shop: ${fmtDur(data?.avgDurationMinutes)}`,
    ];
    if (filteredSalesmen.length) {
      lines.push(``, `*Salesman Breakdown:*`);
      filteredSalesmen.slice(0, 10).forEach((s, i) => {
        lines.push(
          `${i + 1}. ${s.salesmanName} — ${s.totalVisits} visits (${s.productiveVisits} deals) • Sales ${inr(s.salesAmount)}`,
        );
      });
    }
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      toast.success("Visit summary copy ho gayi — WhatsApp par paste karein");
    } catch {
      toast.error("Clipboard copy blocked");
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard
          label="Total Market Visits"
          value={String(data?.totalVisits ?? 0)}
          tone="primary"
          hint={`${data?.shopVisits ?? 0} shops • ${data?.distributorVisits ?? 0} dist/CSA`}
        />
        <StatCard
          label="Productive Deals"
          value={String(data?.productiveVisits ?? 0)}
          tone="success"
          hint={`${data?.uniqueOutlets ?? 0} unique outlets`}
        />
        <StatCard
          label="Sales Generated"
          value={compactInr(data?.totalPeriodSales ?? 0)}
          tone="success"
          hint={`From visits: ${compactInr(data?.salesFromVisits ?? 0)}`}
        />
        <StatCard
          label="Collections"
          value={compactInr(data?.collectionsInPeriod ?? 0)}
          tone="warning"
          hint="Collected in period"
        />
        <StatCard
          label="Avg Time / Shop"
          value={fmtDur(data?.avgDurationMinutes)}
          hint={data?.isAllIndia ? "All India Scope" : "Team Scope"}
        />
      </div>

      <Section
        title={
          subView === "timeline"
            ? `Shop-by-Shop Visit Timeline (${filteredTimeline.length})`
            : `Salesman Visit Summary (${filteredSalesmen.length})`
        }
        action={
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              onClick={handleCopyWhatsApp}
              disabled={!timeline.length}
            >
              <Copy className="mr-1 size-3.5" /> WhatsApp
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                downloadReportExcel(buildExport()).catch((e: Error) => toast.error(e.message))
              }
              disabled={!timeline.length}
            >
              <FileSpreadsheet className="mr-1 size-3.5" /> Excel
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                downloadReportPdf(buildExport()).catch((e: Error) => toast.error(e.message))
              }
              disabled={!timeline.length}
            >
              <Download className="mr-1 size-3.5" /> PDF
            </Button>
          </div>
        }
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 rounded-xl border border-border/60 p-1">
            <Button
              size="sm"
              variant={subView === "timeline" ? "default" : "ghost"}
              className="h-7 px-3 text-xs"
              onClick={() => setSubView("timeline")}
            >
              <Store className="mr-1 size-3.5" /> Shop Timeline ({filteredTimeline.length})
            </Button>
            <Button
              size="sm"
              variant={subView === "salesmen" ? "default" : "ghost"}
              className="h-7 px-3 text-xs"
              onClick={() => setSubView("salesmen")}
            >
              <Users className="mr-1 size-3.5" /> Salesman Summary ({filteredSalesmen.length})
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px]">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
              <Input
                className="h-8 pl-8 text-xs"
                placeholder="Search shop, salesman, order…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <Select value={salesmanFilter} onValueChange={setSalesmanFilter}>
              <SelectTrigger className="h-8 w-[170px] text-xs">
                <SelectValue placeholder="All Salesmen" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Team</SelectItem>
                {(data?.salesmen ?? []).map((sm) => (
                  <SelectItem key={sm.id} value={sm.id}>
                    {sm.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {(data?.states ?? []).length > 0 ? (
              <Select value={stateFilter} onValueChange={setStateFilter}>
                <SelectTrigger className="h-8 w-[145px] text-xs">
                  <SelectValue placeholder="All Locations" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Locations</SelectItem>
                  {data!.states.map((st) => (
                    <SelectItem key={st} value={st}>
                      {st}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
          </div>
        </div>

        {subView === "timeline" ? (
          <div className="mb-3 flex flex-wrap gap-1.5">
            {(
              [
                ["all", "All Visits"],
                ["productive", "Productive / Deals"],
                ["no_order", "No Order Visits"],
                ["distributor", "Distributor / CSA Visits"],
                ["direct_order", "Direct Order Deals"],
              ] as [KindFilter, string][]
            ).map(([k, lbl]) => (
              <Button
                key={k}
                size="sm"
                variant={kindFilter === k ? "default" : "outline"}
                className="h-7 px-2.5 text-xs"
                onClick={() => setKindFilter(k)}
              >
                {lbl}
              </Button>
            ))}
          </div>
        ) : null}

        {isLoading ? (
          <p className="py-6 text-sm text-muted-foreground">Loading market visits…</p>
        ) : error ? (
          <p className="py-4 text-sm text-destructive">
            Error loading visits: {(error as Error).message}
          </p>
        ) : subView === "timeline" ? (
          filteredTimeline.length === 0 ? (
            <p className="py-6 text-sm text-muted-foreground">
              Is date range / filter me koi visit record nahi mila.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                    <th className="px-2 py-2 font-medium">Date & Salesman</th>
                    <th className="px-2 py-2 font-medium">Shop / Party & Location</th>
                    <th className="px-2 py-2 font-medium">Shop In → Out</th>
                    <th className="px-2 py-2 text-right font-medium">Stay</th>
                    <th className="px-2 py-2 font-medium">Deals / Outcome</th>
                    <th className="px-2 py-2 text-right font-medium">Sales</th>
                    <th className="px-2 py-2 text-right font-medium">Collection</th>
                    <th className="px-2 py-2 text-right font-medium">GPS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {filteredTimeline.map((r) => (
                    <tr
                      key={r.id}
                      className="cursor-pointer hover:bg-muted/40"
                      onClick={() => setSelectedVisit(r)}
                    >
                      <td className="px-2 py-2">
                        <p className="font-medium">{r.salesmanName}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {fmtDate(r.workDate)}
                          {r.dutyPunchIn
                            ? ` · Duty ${fmtTime(r.dutyPunchIn)}–${r.dutyPunchOut ? fmtTime(r.dutyPunchOut) : "Active"}`
                            : ""}
                        </p>
                      </td>
                      <td className="px-2 py-2">
                        <p className="font-medium">{r.partyName}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {r.city}
                          {r.state !== "Unspecified" ? `, ${r.state}` : ""}
                          {r.distributorName !== "—" ? ` · ${r.distributorName}` : ""}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-xs">
                        <p className="font-medium">
                          {fmtTime(r.checkedInAt)} → {fmtTime(r.checkedOutAt)}
                        </p>
                        {checkoutSourceHint[r.checkoutSource] ? (
                          <p className="text-[10px] text-muted-foreground">
                            {checkoutSourceHint[r.checkoutSource]}
                          </p>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-right text-xs font-medium">
                        {fmtDur(r.durationMinutes)}
                      </td>
                      <td className="max-w-[230px] px-2 py-2 text-xs">
                        <div className="flex flex-wrap items-center gap-1">
                          <Badge
                            variant={
                              r.productive
                                ? "default"
                                : r.kind === "distributor"
                                  ? "outline"
                                  : "secondary"
                            }
                            className="text-[10px]"
                          >
                            {r.kind === "distributor"
                              ? "Dist/CSA"
                              : r.kind === "direct_order"
                                ? "Direct Order"
                                : r.productive
                                  ? "Deal Closed"
                                  : "No Order"}
                          </Badge>
                          {r.orders.map((o) => (
                            <span
                              key={o.id}
                              className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary"
                            >
                              {o.orderNo}
                            </span>
                          ))}
                        </div>
                        {r.notes ? (
                          <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                            {r.notes}
                          </p>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-right font-semibold">
                        {r.salesAmount > 0 ? (
                          <span className="text-success">{inr(r.salesAmount)}</span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-right text-xs">
                        {r.collectionAmount > 0 ? inr(r.collectionAmount) : "—"}
                      </td>
                      <td
                        className="whitespace-nowrap px-2 py-2 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {r.lat != null && r.lng != null ? (
                          <a
                            href={`https://www.google.com/maps?q=${r.lat},${r.lng}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                          >
                            <MapPin className="size-3" /> Maps
                            <ExternalLink className="size-2.5" />
                          </a>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : filteredSalesmen.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">No salesman summary rows found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                  <th className="px-2 py-2 font-medium">Salesman / Role</th>
                  <th className="px-2 py-2 text-right font-medium">Total Visits</th>
                  <th className="px-2 py-2 text-right font-medium">Shops / Dist</th>
                  <th className="px-2 py-2 text-right font-medium">Productive</th>
                  <th className="px-2 py-2 text-right font-medium">Unique Outlets</th>
                  <th className="px-2 py-2 text-right font-medium">Orders</th>
                  <th className="px-2 py-2 text-right font-medium">Total Sales</th>
                  <th className="px-2 py-2 text-right font-medium">Collections</th>
                  <th className="px-2 py-2 text-right font-medium">Avg Stay</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {filteredSalesmen.map((s) => (
                  <tr
                    key={s.salesmanId}
                    className="cursor-pointer hover:bg-muted/40"
                    onClick={() => {
                      setSalesmanFilter(s.salesmanId);
                      setSubView("timeline");
                    }}
                  >
                    <td className="px-2 py-2">
                      <p className="font-medium">{s.salesmanName}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {roleLabel[s.salesmanRole as AppRole] ?? s.salesmanRole.toUpperCase()}
                        {s.state !== "Unspecified" ? ` · ${s.state}` : ""}
                      </p>
                    </td>
                    <td className="px-2 py-2 text-right font-semibold">{s.totalVisits}</td>
                    <td className="px-2 py-2 text-right text-xs text-muted-foreground">
                      {s.shopVisits} / {s.distributorVisits}
                    </td>
                    <td className="px-2 py-2 text-right font-medium text-success">
                      {s.productiveVisits}
                    </td>
                    <td className="px-2 py-2 text-right">{s.uniqueShops}</td>
                    <td className="px-2 py-2 text-right">{s.totalOrders}</td>
                    <td className="px-2 py-2 text-right font-semibold">{inr(s.salesAmount)}</td>
                    <td className="px-2 py-2 text-right">{inr(s.collectionAmount)}</td>
                    <td className="px-2 py-2 text-right text-xs">{fmtDur(s.avgDurationMinutes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Dialog open={!!selectedVisit} onOpenChange={(o) => (!o ? setSelectedVisit(null) : null)}>
        <DialogContent className="max-w-lg">
          {selectedVisit ? (
            <>
              <DialogHeader>
                <DialogTitle>{selectedVisit.partyName}</DialogTitle>
              </DialogHeader>
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-2 rounded-xl border border-border/60 bg-muted/30 p-3">
                  <div>
                    <p className="text-muted-foreground">Salesman</p>
                    <p className="font-medium">{selectedVisit.salesmanName}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Date & Duty</p>
                    <p className="font-medium">
                      {fmtDate(selectedVisit.workDate)} (
                      {fmtTime(selectedVisit.dutyPunchIn)} → {fmtTime(selectedVisit.dutyPunchOut)})
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Shop In → Out</p>
                    <p className="flex items-center gap-1 font-medium">
                      <Clock className="size-3" />
                      {fmtTime(selectedVisit.checkedInAt)} → {fmtTime(selectedVisit.checkedOutAt)}{" "}
                      ({fmtDur(selectedVisit.durationMinutes)})
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Location / Distributor</p>
                    <p className="font-medium">
                      {selectedVisit.city} · {selectedVisit.distributorName}
                    </p>
                  </div>
                </div>

                {selectedVisit.notes ? (
                  <div className="rounded-xl border border-border/60 p-2.5">
                    <p className="text-muted-foreground">Visit Remark / Notes</p>
                    <p className="mt-0.5 font-medium">{selectedVisit.notes}</p>
                  </div>
                ) : null}

                <div className="rounded-xl border border-border/60 p-2.5">
                  <p className="font-medium">
                    Business Deals / Orders ({selectedVisit.orders.length})
                  </p>
                  {selectedVisit.orders.length === 0 ? (
                    <p className="mt-1 text-muted-foreground">
                      Is visit par koi order generate nahi hua. Collection:{" "}
                      {inr(selectedVisit.collectionAmount)}
                    </p>
                  ) : (
                    <div className="mt-1.5 space-y-1">
                      {selectedVisit.orders.map((o) => (
                        <div key={o.id} className="flex items-center justify-between">
                          <span>
                            {o.orderNo} · <span className="capitalize">{o.status}</span> ·{" "}
                            {fmtTime(o.createdAt)}
                          </span>
                          <span className="font-semibold text-success">{inr(o.amount)}</span>
                        </div>
                      ))}
                      {selectedVisit.collectionAmount > 0 ? (
                        <div className="flex items-center justify-between border-t border-border/60 pt-1">
                          <span>Payment Collected</span>
                          <span className="font-semibold">{inr(selectedVisit.collectionAmount)}</span>
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>

                {selectedVisit.lat != null && selectedVisit.lng != null ? (
                  <a
                    href={`https://www.google.com/maps?q=${selectedVisit.lat},${selectedVisit.lng}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline"
                  >
                    <MapPin className="size-3.5" /> Open Visit Location in Google Maps (
                    {selectedVisit.lat.toFixed(5)}, {selectedVisit.lng.toFixed(5)})
                    <ExternalLink className="size-3" />
                  </a>
                ) : null}
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
