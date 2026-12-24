import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Download } from "lucide-react";
import { Shell, Section, StatCard } from "@/components/sfa/Shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { fetchRetailerDetail } from "@/lib/retailer-detail";
import { stripVisitMeta } from "@/lib/visit-meta";
import { downloadReportPdf, rs } from "@/lib/report-pdf";
import { inr } from "@/lib/sfa";

export const Route = createFileRoute("/_authenticated/admin-retailer/$id")({
  head: () => ({
    meta: [
      { title: "Retailer Detail — POPPiK SFA" },
      { name: "description", content: "Full retailer/outlet profile: mapped distributor, orders, payments, market visits, claims, and BA counter sales." },
      { property: "og:title", content: "Retailer Detail — POPPiK SFA" },
      { property: "og:description", content: "Complete retailer drill-down from the admin control tower." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AdminRetailerDetailPage,
});

const num = (v: unknown) => Number(v ?? 0);
const d = (v: string | null | undefined) => (v ? new Date(v).toLocaleString("en-IN") : "—");

function AdminRetailerDetailPage() {
  const { id } = Route.useParams();
  const [stockSearch, setStockSearch] = useState("");
  const { data, isLoading } = useQuery({
    queryKey: ["admin-retailer-detail", id],
    queryFn: () => fetchRetailerDetail(id),
  });

  const ret = data?.retailer;
  const orders = data?.orders ?? [];
  const collections = data?.collections ?? [];
  const visits = data?.visits ?? [];
  const claims = data?.claims ?? [];
  const baProfiles = data?.baProfiles ?? [];
  const baStock = data?.baStock ?? [];
  const baSales = data?.baSales ?? [];
  const profileNames = data?.profileNames ?? new Map<string, string>();

  const totalOrderValue = orders
    .filter((o) => o.status !== "rejected")
    .reduce((s, o) => s + num(o.total_amount), 0);
  const totalPaid = collections
    .filter((c) => c.status === "approved")
    .reduce((s, c) => s + num(c.amount), 0);
  const totalBaSales = baSales.reduce((s, x) => s + num(x.amount), 0);
  const totalBaStockUnits = baStock.reduce((s, x) => s + num(x.qty), 0);

  const filteredBaStock = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    return (data?.baStock ?? []).filter((x) => {
      const p = x.products as { name: string; sku: string } | null;
      if (!q) return true;
      return (p?.name ?? "").toLowerCase().includes(q) || (p?.sku ?? "").toLowerCase().includes(q);
    });
  }, [data?.baStock, stockSearch]);

  const exportPdf = () => {
    if (!ret) return;
    const distInfo = ret.distributors as { name: string; city: string | null } | null;
    downloadReportPdf({
      fileName: `poppik-retailer-${ret.name.replace(/\s+/g, "-").toLowerCase()}.pdf`,
      title: `Retailer Detail — ${ret.name}`,
      subtitle: `${ret.retailer_type ?? "Retailer"} • ${[ret.address, ret.area, ret.city, ret.state, ret.pincode].filter(Boolean).join(", ")} • Dist: ${distInfo?.name ?? "Unmapped"}`,
      meta: [
        `Total order value: ${rs(totalOrderValue)}`,
        `Payments received: ${rs(totalPaid)}`,
        `Outstanding: ${rs(ret.outstanding)}`,
        `Total visits: ${visits.length}`,
        `BA counter sales: ${rs(totalBaSales)}`,
        `Generated: ${new Date().toLocaleString("en-IN")}`,
      ],
      tables: [
        {
          title: "Orders",
          head: ["Order", "Distributor / Booked By / Status / Date", "Amount"],
          rows: orders.map((o) => [
            o.order_no,
            `${(o.distributors as { name: string } | null)?.name ?? "—"} • ${o.salesman_id ? profileNames.get(o.salesman_id) ?? "Team" : "Self"} • ${o.status} • ${d(o.created_at)}`,
            rs(o.total_amount),
          ]),
          align: ["left", "left", "right"],
        },
        {
          title: "Payments (Collections)",
          head: ["Date", "Mode / Collected By / Status", "Amount"],
          rows: collections.map((c) => [
            d(c.created_at),
            `${c.mode}${c.reference ? ` • ${c.reference}` : ""} • ${profileNames.get(c.salesman_id) ?? "Team"} • ${c.status}`,
            rs(c.amount),
          ]),
          align: ["left", "left", "right"],
        },
        {
          title: "Market Visits",
          head: ["Date", "Visited By / Notes", "Outcome"],
          rows: visits.map((v) => {
            const cleanNote = stripVisitMeta(v.notes);
            return [
              d(v.checked_in_at),
              `${profileNames.get(v.salesman_id) ?? "Team"}${cleanNote ? ` • ${cleanNote}` : ""}`,
              v.productive ? "Productive" : "No order",
            ];
          }),
          align: ["left", "left", "right"],
        },
      ],
    }).catch((e: Error) => toast.error(e.message));
  };

  if (isLoading || !ret) {
    return (
      <Shell title="Retailer Detail" subtitle="Loading…">
        <p className="p-4 text-sm text-muted-foreground">{isLoading ? "Loading…" : "Retailer not found."}</p>
      </Shell>
    );
  }

  const distInfo = ret.distributors as { name: string; city: string | null; state: string | null } | null;

  return (
    <Shell
      title={ret.name}
      subtitle={`${(ret.retailer_type ?? "retailer").toUpperCase()} • ${[ret.area, ret.city, ret.state].filter(Boolean).join(", ") || "—"}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild size="sm" variant="outline">
          <Link to="/admin-report/$card" params={{ card: "retailers" }}>
            <ArrowLeft className="mr-1 size-3.5" /> Back to Retailers report
          </Link>
        </Button>
        <Button size="sm" onClick={exportPdf}>
          <Download className="mr-1 size-3.5" /> Download PDF
        </Button>
      </div>

      <Section title="Profile">
        <div className="grid gap-2 p-3 text-sm sm:grid-cols-2">
          <p><span className="text-muted-foreground">Owner:</span> {ret.owner_name ?? "—"}</p>
          <p><span className="text-muted-foreground">Outlet Type:</span> {(ret.retailer_type ?? "—").toUpperCase()}</p>
          <p><span className="text-muted-foreground">Phone:</span> {ret.phone ?? "—"}</p>
          <p><span className="text-muted-foreground">Email:</span> {ret.email ?? "—"}</p>
          <p><span className="text-muted-foreground">Address:</span> {[ret.address, ret.area, ret.city, ret.state, ret.pincode].filter(Boolean).join(", ") || "—"}</p>
          <p><span className="text-muted-foreground">GSTIN:</span> {ret.gstin ?? "—"}</p>
          <p><span className="text-muted-foreground">Margin % / Display:</span> {num(ret.margin_pct)}% / {inr(ret.display_amount)}</p>
          <p>
            <span className="text-muted-foreground">Mapped Distributor:</span>{" "}
            {ret.distributor_id && distInfo ? (
              <Link to="/admin-distributor/$id" params={{ id: ret.distributor_id }} className="font-medium text-primary hover:underline">
                {distInfo.name}{distInfo.city ? ` (${distInfo.city})` : ""}
              </Link>
            ) : (
              "Unmapped"
            )}
          </p>
        </div>
      </Section>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-4">
        <StatCard label="Total order value" value={inr(totalOrderValue)} tone="primary" />
        <StatCard label="Payments received" value={inr(totalPaid)} tone="success" />
        <StatCard label="Outstanding" value={inr(ret.outstanding)} tone="danger" />
        <StatCard
          label={baSales.length > 0 || baProfiles.length > 0 ? "BA counter sales" : "Market visits"}
          value={baSales.length > 0 || baProfiles.length > 0 ? inr(totalBaSales) : String(visits.length)}
          {...(baSales.length > 0 ? { hint: `${baSales.length} entries • ${totalBaStockUnits} stock pcs` } : {})}
        />
      </div>

      {baProfiles.length > 0 && (
        <Section title={`Assigned Beauty Advisors — ${baProfiles.length}`}>
          <div className="divide-y divide-border/60">
            {baProfiles.map((b) => (
              <div key={b.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{b.full_name}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {b.designation ?? "Beauty Advisor"}{b.phone ? ` • ${b.phone}` : ""}
                  </p>
                </div>
                <Badge variant="secondary">BA</Badge>
              </div>
            ))}
          </div>
        </Section>
      )}

      <Section title={`Orders — ${orders.length}`}>
        {orders.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No orders.</p>
        ) : (
          <div className="divide-y divide-border/60">
            {orders.map((o) => (
              <div key={o.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{o.order_no}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {(o.distributors as { name: string } | null)?.name ?? "—"} •{" "}
                    {o.salesman_id ? profileNames.get(o.salesman_id) ?? "Team" : "Self"} • {o.status} • {d(o.created_at)}
                  </p>
                </div>
                <span className="w-32 shrink-0 text-right font-semibold tabular-nums">{inr(o.total_amount)}</span>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title={`Payments Received — ${collections.length}`}>
        {collections.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No payments recorded.</p>
        ) : (
          <div className="divide-y divide-border/60">
            {collections.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{c.mode}{c.reference ? ` • ${c.reference}` : ""}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {profileNames.get(c.salesman_id) ?? "Team"} • {c.status} • {d(c.created_at)}
                  </p>
                </div>
                <span className="w-32 shrink-0 text-right font-semibold tabular-nums">{inr(c.amount)}</span>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title={`Market Visits — ${visits.length}`}>
        {visits.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No visits recorded.</p>
        ) : (
          <div className="max-h-80 divide-y divide-border/60 overflow-auto">
            {visits.map((v) => {
              const cleanNote = stripVisitMeta(v.notes);
              return (
                <div key={v.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{profileNames.get(v.salesman_id) ?? "Team member"}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {d(v.checked_in_at)}{cleanNote ? ` • ${cleanNote}` : ""}
                    </p>
                  </div>
                  <Badge variant={v.productive ? "default" : "secondary"}>
                    {v.productive ? "Productive" : "No order"}
                  </Badge>
                </div>
              );
            })}
          </div>
        )}
      </Section>

      {(baStock.length > 0 || baSales.length > 0) && (
        <>
          <Section title={`BA Counter Stock — ${baStock.length} SKUs (${totalBaStockUnits} pcs)`}>
            <div className="border-b border-border/60 p-3">
              <Input
                placeholder="Search BA stock product or SKU…"
                value={stockSearch}
                onChange={(e) => setStockSearch(e.target.value)}
                className="h-9"
              />
            </div>
            <div className="max-h-80 divide-y divide-border/60 overflow-auto">
              {filteredBaStock.map((x) => {
                const p = x.products as { name: string; sku: string; mrp: number } | null;
                return (
                  <div key={x.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{p?.name ?? "Product"}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {p?.sku ?? "—"} • MRP {inr(p?.mrp)} • BA: {profileNames.get(x.ba_id) ?? "BA"}
                      </p>
                    </div>
                    <span className="w-24 shrink-0 text-right font-semibold tabular-nums">{x.qty} pcs</span>
                  </div>
                );
              })}
            </div>
          </Section>

          <Section title={`Recent BA Counter Sales — ${baSales.length} entries`}>
            <div className="max-h-80 divide-y divide-border/60 overflow-auto">
              {baSales.map((s) => {
                const p = s.products as { name: string; sku: string } | null;
                return (
                  <div key={s.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{p?.name ?? "Product"}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {s.sale_date} • {s.qty} pcs @ {inr(s.rate)} • {profileNames.get(s.ba_id) ?? "BA"}
                      </p>
                    </div>
                    <span className="w-28 shrink-0 text-right font-semibold tabular-nums">{inr(s.amount)}</span>
                  </div>
                );
              })}
            </div>
          </Section>
        </>
      )}

      {claims.length > 0 && (
        <Section title={`Claims — ${claims.length}`}>
          <div className="divide-y divide-border/60">
            {claims.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{(c.distributors as { name: string } | null)?.name ?? "Distributor"}</p>
                  <p className="text-[11px] text-muted-foreground">
                    Extra margin {inr(c.extra_margin)} • Display {inr(c.display_amount)} • {c.status} • {d(c.created_at)}
                  </p>
                </div>
                <span className="w-32 shrink-0 text-right font-semibold tabular-nums">{inr(c.claim_amount)}</span>
              </div>
            ))}
          </div>
        </Section>
      )}
    </Shell>
  );
}
