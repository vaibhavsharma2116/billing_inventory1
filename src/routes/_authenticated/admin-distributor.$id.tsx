import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Download } from "lucide-react";
import { Shell, Section, StatCard } from "@/components/sfa/Shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { fetchDistributorDetail } from "@/lib/distributor-detail";
import { downloadReportPdf, rs } from "@/lib/report-pdf";
import { inr } from "@/lib/sfa";

export const Route = createFileRoute("/_authenticated/admin-distributor/$id")({
  head: () => ({
    meta: [
      { title: "Distributor Detail — POPPiK SFA" },
      { name: "description", content: "Full distributor profile: mapped retailers, live stock, primary & secondary orders, deliveries, payments, and claims." },
      { property: "og:title", content: "Distributor Detail — POPPiK SFA" },
      { property: "og:description", content: "Complete distributor drill-down from the admin control tower." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AdminDistributorDetailPage,
});

const num = (v: unknown) => Number(v ?? 0);
const d = (v: string | null | undefined) => (v ? new Date(v).toLocaleString("en-IN") : "—");

function AdminDistributorDetailPage() {
  const { id } = Route.useParams();
  const [retSearch, setRetSearch] = useState("");
  const [stockSearch, setStockSearch] = useState("");
  const { data, isLoading } = useQuery({
    queryKey: ["admin-distributor-detail", id],
    queryFn: () => fetchDistributorDetail(id),
  });

  const dist = data?.distributor;
  const mappedCsas = data?.mappedCsas ?? [];
  const retailers = data?.retailers ?? [];
  const stock = data?.stock ?? [];
  const orders = data?.orders ?? [];
  const deliveries = data?.deliveries ?? [];
  const collections = data?.collections ?? [];
  const csaPayments = data?.csaPayments ?? [];
  const claims = data?.claims ?? [];
  const profileNames = data?.profileNames ?? new Map<string, string>();

  const secondaryOrders = orders.filter((o) => o.kind === "secondary");
  const primaryOrders = orders.filter((o) => o.kind === "primary");

  const secondaryBilling = secondaryOrders
    .filter((o) => o.status !== "rejected")
    .reduce((s, o) => s + num(o.total_amount), 0);
  const primaryPurchase = primaryOrders
    .filter((o) => o.status !== "rejected")
    .reduce((s, o) => s + num(o.total_amount), 0);
  const stockValue = stock.reduce(
    (s, x) => s + (num(x.physical_qty) - num(x.reserved_qty)) * num((x.products as { ptr: number } | null)?.ptr),
    0,
  );
  const received = collections
    .filter((p) => p.status === "approved")
    .reduce((s, p) => s + num(p.amount), 0);

  const filteredRetailers = useMemo(() => {
    const q = retSearch.trim().toLowerCase();
    return (data?.retailers ?? []).filter(
      (r) => !q || r.name.toLowerCase().includes(q) || (r.city ?? "").toLowerCase().includes(q) || (r.area ?? "").toLowerCase().includes(q),
    );
  }, [data?.retailers, retSearch]);

  const activeOrFilteredStock = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    return (data?.stock ?? []).filter((x) => {
      const prod = x.products as { name: string; sku: string } | null;
      if (!q) return true;
      return (prod?.name ?? "").toLowerCase().includes(q) || (prod?.sku ?? "").toLowerCase().includes(q);
    });
  }, [data?.stock, stockSearch]);

  const exportPdf = () => {
    if (!dist) return;
    downloadReportPdf({
      fileName: `poppik-distributor-${dist.name.replace(/\s+/g, "-").toLowerCase()}.pdf`,
      title: `Distributor Detail — ${dist.name}`,
      subtitle: `${dist.address ?? ""} ${dist.city ?? ""} ${dist.state ?? ""} • GSTIN ${dist.gstin ?? "—"} • ${dist.phone ?? ""} ${dist.email ?? ""}`,
      meta: [
        `Mapped retailers: ${retailers.length}`,
        `Secondary billing: ${rs(secondaryBilling)}`,
        `Primary purchase: ${rs(primaryPurchase)}`,
        `Live stock value: ${rs(stockValue)}`,
        `Payments received: ${rs(received)}`,
        `Outstanding: ${rs(dist.outstanding)}`,
        `Generated: ${new Date().toLocaleString("en-IN")}`,
      ],
      tables: [
        {
          title: "Mapped Retailers",
          head: ["Retailer", "Type / Area / City", "Outstanding"],
          rows: retailers.map((r) => [
            r.name,
            `${r.retailer_type ?? "—"} • ${[r.area, r.city, r.pincode].filter(Boolean).join(", ") || "—"}`,
            rs(r.outstanding),
          ]),
          align: ["left", "left", "right"],
        },
        {
          title: "Live Stock",
          head: ["Product", "SKU / PTR", "Physical", "Reserved", "Available"],
          rows: stock.map((x) => {
            const p = x.products as { name: string; sku: string; ptr: number } | null;
            return [
              p?.name ?? "Product",
              `${p?.sku ?? "—"} • PTR ${rs(num(p?.ptr))}`,
              String(num(x.physical_qty)),
              String(num(x.reserved_qty)),
              String(num(x.physical_qty) - num(x.reserved_qty)),
            ];
          }),
          align: ["left", "left", "right", "right", "right"],
        },
        {
          title: "Orders (Primary & Secondary)",
          head: ["Order", "Type / Party / Status / Date", "Amount"],
          rows: orders.map((o) => {
            const party =
              o.kind === "primary"
                ? (o.csas as { name: string } | null)?.name ?? "CSA"
                : (o.retailers as { name: string } | null)?.name ?? "Retailer";
            return [o.order_no, `${o.kind} • ${party} • ${o.status} • ${d(o.created_at)}`, rs(o.total_amount)];
          }),
          align: ["left", "left", "right"],
        },
        {
          title: "Collections (Payment In)",
          head: ["Retailer", "Mode / Collected By / Status / Date", "Amount"],
          rows: collections.map((c) => [
            c.retailers?.name ?? "Direct / Distributor",
            `${c.mode}${c.reference ? ` • ${c.reference}` : ""} • ${profileNames.get(c.salesman_id) ?? "Team"} • ${c.status} • ${d(c.created_at)}`,
            rs(c.amount),
          ]),
          align: ["left", "left", "right"],
        },
      ],
    }).catch((e: Error) => toast.error(e.message));
  };

  if (isLoading || !dist) {
    return (
      <Shell title="Distributor Detail" subtitle="Loading…">
        <p className="p-4 text-sm text-muted-foreground">{isLoading ? "Loading…" : "Distributor not found."}</p>
      </Shell>
    );
  }

  const csaInfo = dist.csas as { name: string; city: string | null } | null;
  const csaSubtitle = mappedCsas.length > 0
    ? mappedCsas.map((c) => c.name).join(", ") + " CSA • "
    : csaInfo
      ? `${csaInfo.name} CSA • `
      : "";

  return (
    <Shell
      title={dist.name}
      subtitle={`${csaSubtitle}${dist.city ?? "—"}, ${dist.state ?? "—"}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild size="sm" variant="outline">
          <Link to="/admin-report/$card" params={{ card: "distributors" }}>
            <ArrowLeft className="mr-1 size-3.5" /> Back to Distributors report
          </Link>
        </Button>
        <Button size="sm" onClick={exportPdf}>
          <Download className="mr-1 size-3.5" /> Download PDF
        </Button>
      </div>

      <Section title="Profile">
        <div className="grid gap-2 p-3 text-sm sm:grid-cols-2">
          <p><span className="text-muted-foreground">Address:</span> {dist.address ?? "—"}</p>
          <p><span className="text-muted-foreground">City / State:</span> {dist.city ?? "—"}, {dist.state ?? "—"}</p>
          <p><span className="text-muted-foreground">Phone:</span> {dist.phone ?? "—"}</p>
          <p><span className="text-muted-foreground">Email:</span> {dist.email ?? "—"}</p>
          <p><span className="text-muted-foreground">GSTIN:</span> {dist.gstin ?? "—"}</p>
          <p>
            <span className="text-muted-foreground">Mapped CSA(s):</span>{" "}
            {mappedCsas.length > 0 ? (
              <span className="inline-flex flex-wrap gap-1.5">
                {mappedCsas.map((c) => (
                  <Link
                    key={c.id}
                    to="/admin-csa/$id"
                    params={{ id: c.id }}
                    className="inline-flex items-center rounded bg-muted px-2 py-0.5 text-xs font-medium text-primary hover:underline"
                  >
                    {c.name}
                    {c.city ? ` (${c.city})` : ""}
                    {mappedCsas.length > 1 && c.id === dist.csa_id ? " • Primary" : ""}
                  </Link>
                ))}
              </span>
            ) : dist.csa_id && csaInfo ? (
              <Link to="/admin-csa/$id" params={{ id: dist.csa_id }} className="font-medium text-primary hover:underline">
                {csaInfo.name}{csaInfo.city ? ` (${csaInfo.city})` : ""}
              </Link>
            ) : (
              "—"
            )}
          </p>
        </div>
      </Section>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-5">
        <StatCard label="Secondary sales" value={inr(secondaryBilling)} tone="success" />
        <StatCard label="Primary purchase" value={inr(primaryPurchase)} tone="primary" />
        <StatCard label="Live stock value" value={inr(stockValue)} />
        <StatCard label="Payments received" value={inr(received)} tone="warning" />
        <StatCard label="Outstanding" value={inr(dist.outstanding)} tone="danger" />
      </div>

      <Section title={`Mapped Retailers — ${retailers.length}`}>
        <div className="border-b border-border/60 p-3">
          <Input
            placeholder="Search retailer by name, city or area…"
            value={retSearch}
            onChange={(e) => setRetSearch(e.target.value)}
            className="h-9"
          />
        </div>
        {filteredRetailers.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No retailers mapped.</p>
        ) : (
          <div className="max-h-96 divide-y divide-border/60 overflow-auto">
            {filteredRetailers.map((r) => (
              <Link
                key={r.id}
                to="/admin-retailer/$id"
                params={{ id: r.id }}
                className="flex items-center justify-between gap-3 p-3 text-sm transition-colors hover:bg-muted/50"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{r.name}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {r.retailer_type ?? "—"} • {[r.area, r.city, r.pincode].filter(Boolean).join(", ") || "—"}
                    {r.phone ? ` • ${r.phone}` : ""}
                  </p>
                </div>
                <span className="w-32 shrink-0 text-right font-semibold tabular-nums">{inr(r.outstanding)}</span>
              </Link>
            ))}
          </div>
        )}
      </Section>

      <Section title={`Live Stock — ${stock.length} SKUs`}>
        <div className="border-b border-border/60 p-3">
          <Input
            placeholder="Search product or SKU…"
            value={stockSearch}
            onChange={(e) => setStockSearch(e.target.value)}
            className="h-9"
          />
        </div>
        {activeOrFilteredStock.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No stock records.</p>
        ) : (
          <div className="max-h-96 divide-y divide-border/60 overflow-auto">
            {activeOrFilteredStock.map((x) => {
              const p = x.products as { name: string; sku: string; ptr: number } | null;
              const avail = num(x.physical_qty) - num(x.reserved_qty);
              return (
                <div key={x.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{p?.name ?? "Product"}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {p?.sku ?? "—"} • PTR {inr(p?.ptr)} • Physical {x.physical_qty} / Reserved {x.reserved_qty}
                    </p>
                  </div>
                  <span className="w-24 shrink-0 text-right font-semibold tabular-nums">{avail}</span>
                </div>
              );
            })}
          </div>
        )}
      </Section>

      <Section title={`Orders — ${orders.length}`}>
        {orders.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No orders.</p>
        ) : (
          <div className="divide-y divide-border/60">
            {orders.map((o) => {
              const party =
                o.kind === "primary"
                  ? (o.csas as { name: string } | null)?.name ?? "CSA"
                  : (o.retailers as { name: string } | null)?.name ?? "Retailer";
              return (
                <div key={o.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{o.order_no}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {o.kind} • {party}
                      {o.salesman_id ? ` • ${profileNames.get(o.salesman_id) ?? "Team"}` : ""} • {o.status} • {d(o.created_at)}
                    </p>
                  </div>
                  <span className="w-32 shrink-0 text-right font-semibold tabular-nums">{inr(o.total_amount)}</span>
                </div>
              );
            })}
          </div>
        )}
      </Section>

      <Section title={`Deliveries — ${deliveries.length}`}>
        {deliveries.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No deliveries.</p>
        ) : (
          <div className="divide-y divide-border/60">
            {deliveries.map((x) => (
              <div key={x.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">LR {x.lr_no ?? "—"}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {x.transporter_name ?? "—"}{x.transporter_mobile ? ` (${x.transporter_mobile})` : ""} •{" "}
                    {(x.csas as { name: string } | null)?.name ?? "—"} • {d(x.dispatch_date)}
                  </p>
                </div>
                <Badge variant="secondary">{x.status}</Badge>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title={`Payments Received (Collections) — ${collections.length}`}>
        {collections.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No collections recorded.</p>
        ) : (
          <div className="divide-y divide-border/60">
            {collections.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{c.retailers?.name ?? "Direct Payment"}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {c.mode}{c.reference ? ` • ${c.reference}` : ""} • {profileNames.get(c.salesman_id) ?? "Team"} • {c.status} • {d(c.created_at)}
                  </p>
                </div>
                <span className="w-32 shrink-0 text-right font-semibold tabular-nums">{inr(c.amount)}</span>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title={`Payments Sent to CSA — ${csaPayments.length}`}>
        {csaPayments.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No CSA payments recorded.</p>
        ) : (
          <div className="divide-y divide-border/60">
            {csaPayments.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{(p.csas as { name: string } | null)?.name ?? "CSA"}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {p.mode}{p.reference ? ` • ${p.reference}` : ""} • {p.status} • {d(p.created_at)}
                  </p>
                </div>
                <span className="w-32 shrink-0 text-right font-semibold tabular-nums">{inr(p.amount)}</span>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title={`Margin & Display Claims — ${claims.length}`}>
        {claims.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No claims submitted.</p>
        ) : (
          <div className="divide-y divide-border/60">
            {claims.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{(c.retailers as { name: string } | null)?.name ?? "Retailer"}</p>
                  <p className="text-[11px] text-muted-foreground">
                    Extra margin {inr(c.extra_margin)} • Display {inr(c.display_amount)}
                    {c.invoice_no ? ` • ${c.invoice_no}` : ""} • {c.status} • {d(c.created_at)}
                  </p>
                </div>
                <span className="w-32 shrink-0 text-right font-semibold tabular-nums">{inr(c.claim_amount)}</span>
              </div>
            ))}
          </div>
        )}
      </Section>
    </Shell>
  );
}
