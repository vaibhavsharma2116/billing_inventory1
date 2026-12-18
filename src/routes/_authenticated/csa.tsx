import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Shell, StatCard, Section } from "@/components/sfa/Shell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Download, Inbox, IndianRupee, Search, Truck } from "lucide-react";
import { DeliveryList } from "@/components/sfa/DeliveryList";
import { compactInr, gstBreakup, inr } from "@/lib/sfa";
import { downloadInvoicePdf } from "@/lib/invoice-pdf";
import { toParty } from "@/lib/invoice-party";
import { fetchParties } from "@/lib/party-ledger";
import { MarginBudget } from "@/components/sfa/MarginBudget";
import { useMe } from "@/hooks/useAuth";
import { receiveDeliveryServerFn } from "@/lib/delivery-receive.functions";
import { computeCsaDistributorBalance, fetchDistributorCsaLinks, isDistributorMappedToCsa } from "@/lib/distributor-csa";

export const Route = createFileRoute("/_authenticated/csa")({
  head: () => ({
    meta: [
      { title: "CSA Panel — POPPiK SFA" },
      {
        name: "description",
        content: "Super stockist panel: distributor orders, approvals, stock and dispatch.",
      },
      { property: "og:title", content: "CSA Panel — POPPiK SFA" },
      {
        property: "og:description",
        content: "Approve distributor orders, invoice and move stock down the supply chain.",
      },
    ],
  }),
  component: CsaPage,
});

function CsaPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [payNote, setPayNote] = useState<Record<string, string>>({});
  const [stockSearch, setStockSearch] = useState("");
  const [ledgerSearch, setLedgerSearch] = useState("");
  const { data: me } = useMe();
  const myCsaId = (me?.profile?.csa_id as string | null) ?? null;

  const { data: payments } = useQuery({
    queryKey: ["csa-payments", myCsaId],
    queryFn: async () => {
      let q = supabase
        .from("csa_payments")
        .select("*, distributors(name, city, outstanding)")
        .order("created_at", { ascending: false })
        .limit(100);
      if (myCsaId) q = q.eq("csa_id", myCsaId);
      const { data } = await q;
      return data ?? [];
    },
  });

  const { data: outgoingPayments } = useQuery({
    queryKey: ["csa-outgoing-payments", myCsaId],
    queryFn: async () => {
      if (!myCsaId) return [];
      const { data } = await (supabase
        .from("collections")
        .select("*")
        .eq("csa_id" as any, myCsaId)
        .order("created_at", { ascending: false }) as any);
      return (data ?? []) as any[];
    },
    enabled: !!myCsaId,
  });

  const reviewPayment = useMutation({
    mutationFn: async ({ id, approve }: { id: string; approve: boolean }) => {
      const { error } = await supabase.rpc("review_csa_payment", {
        _id: id,
        _approve: approve,
        _note: payNote[id]?.trim() ?? "",
      });
      if (error) throw error;
    },
    onSuccess: (_d, v) => {
      toast.success(v.approve ? "Payment approved and outstanding updated" : "Payment rejected");
      qc.invalidateQueries({ queryKey: ["csa-payments"] });
      qc.invalidateQueries({ queryKey: ["csa-panel"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const receiveDepotOrder = useMutation({
    mutationFn: async ({
      orderId,
      accept,
      note,
    }: {
      orderId: string;
      accept: boolean;
      note?: string;
    }) => {
      await receiveDeliveryServerFn({
        data: {
          id: orderId,
          orderId,
          accept,
          note: note?.trim() || "",
        },
      });
    },
    onSuccess: (_d, v) => {
      toast.success(
        v.accept
          ? "Consignment received! Stock released into available warehouse inventory."
          : "Consignment rejected.",
      );
      qc.invalidateQueries({ queryKey: ["csa-panel"] });
      qc.invalidateQueries({ queryKey: ["deliveries"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const pendingPayments = (payments ?? []).filter((p) => p.status === "pending");
  const pendingOutgoing = (outgoingPayments ?? []).filter((p) => p.status === "pending");

  const { data } = useQuery({
    queryKey: ["csa-panel", myCsaId],
    queryFn: async () => {
      let ordersQ = supabase
        .from("orders")
        .select(
          "*, distributors(*), order_items(id, qty, free_qty, rate, product_id, products(name, sku, hsn, mrp))",
        )
        .eq("kind", "primary")
        .order("created_at", { ascending: false });
      if (myCsaId) ordersQ = ordersQ.eq("csa_id", myCsaId);

      const [orders, stock, distributors, products, csas, invoices, depotOrders, linkRes] =
        await Promise.all([
          ordersQ,
          myCsaId
            ? supabase
                .from("csa_stock")
                .select("*, products(name, sku, pts), csas(name)")
                .eq("csa_id", myCsaId)
            : supabase.from("csa_stock").select("*, products(name, sku, pts), csas(name)"),
          supabase.from("distributors").select("*"),
          supabase.from("products").select("*").order("name"),
          supabase.from("csas").select("*"),
          supabase
            .from("invoices")
            .select(
              "*, orders(order_no, discount_amount, kind, csa_id, depot_id, depots(*), distributors(*), order_items(id, qty, free_qty, rate, amount, products(name, sku, hsn, mrp)))",
            )
            .order("created_at", { ascending: false }),
          supabase
            .from("orders")
            .select(
              "*, depots(name, city), order_items(id, qty, free_qty, rate, amount, product_id, products(name, sku)), deliveries(*)",
            )
            .eq("kind", "depot")
            .order("created_at", { ascending: false }),
          fetchDistributorCsaLinks(),
        ]);
      const allInvoices = invoices.data ?? [];
      const invoiceOrder = (i: { orders: unknown }) =>
        i.orders as { kind: string; csa_id: string | null } | null;
      return {
        orders: orders.data ?? [],
        stock: stock.data ?? [],
        distributors: (distributors.data ?? []).filter(
          (d) => !myCsaId || isDistributorMappedToCsa(d, myCsaId, linkRes.links),
        ),
        products: products.data ?? [],
        csas: csas.data ?? [],
        invoices: allInvoices.filter(
          (i) =>
            invoiceOrder(i)?.kind === "primary" &&
            (!myCsaId || invoiceOrder(i)?.csa_id === myCsaId),
        ),
        purchaseInvoices: allInvoices.filter(
          (i) =>
            invoiceOrder(i)?.kind === "depot" && (!myCsaId || invoiceOrder(i)?.csa_id === myCsaId),
        ),
        depotOrders: (depotOrders.data ?? []).filter(
          (o) => !myCsaId || (o.csa_id as string | null) === myCsaId,
        ),
      };
    },
  });

  const { data: parties } = useQuery({
    queryKey: ["parties", myCsaId],
    queryFn: () => fetchParties(myCsaId),
  });
  const ledgerParties = (parties ?? [])
    .filter((p) => p.type === "distributor")
    .filter(
      (p) => !ledgerSearch || p.name.toLowerCase().includes(ledgerSearch.trim().toLowerCase()),
    );

  const orders = data?.orders ?? [];
  const pending = orders.filter((o) => o.status === "pending");
  const godownOrders = orders.filter((o) => (o.notes ?? "").startsWith("Godown sale"));

  const stockValue = (data?.stock ?? []).reduce(
    (s, r) => s + r.physical_qty * Number((r.products as { pts: number } | null)?.pts ?? 0),
    0,
  );
  const billedByDist = new Map<string, number>();
  for (const o of orders) {
    if (o.status === "rejected" || !o.distributor_id) continue;
    billedByDist.set(o.distributor_id, (billedByDist.get(o.distributor_id) ?? 0) + Number(o.total_amount ?? 0));
  }
  const paidByDist = new Map<string, number>();
  for (const p of payments ?? []) {
    if (p.status !== "approved" || !p.distributor_id) continue;
    paidByDist.set(p.distributor_id, (paidByDist.get(p.distributor_id) ?? 0) + Number(p.amount ?? 0));
  }
  const outstanding = myCsaId
    ? (data?.distributors ?? []).reduce(
        (s, d) =>
          s +
          computeCsaDistributorBalance({
            distributorId: d.id,
            csaId: myCsaId,
            primaryCsaId: (d.csa_id as string | null) ?? null,
            distributorOutstanding: Number(d.outstanding),
            billedByDist,
            paidByDist,
          }),
        0,
      )
    : (data?.distributors ?? []).reduce((s, d) => s + Number(d.outstanding), 0);

  const filteredStock = (() => {
    const q = stockSearch.trim().toLowerCase();
    const rows = data?.stock ?? [];
    if (!q) return rows;
    return rows.filter((r) => {
      const p = r.products as { name?: string; sku?: string } | null;
      return `${p?.name ?? ""} ${p?.sku ?? ""}`.toLowerCase().includes(q);
    });
  })();

  const totalDepotBilled = (data?.purchaseInvoices ?? []).reduce(
    (s, i) => s + Number(i.net_amount),
    0,
  );
  const totalApprovedPaid = (outgoingPayments ?? [])
    .filter((p) => p.status === "approved")
    .reduce((s, p) => s + Number(p.amount), 0);
  const totalPendingPaid = (outgoingPayments ?? [])
    .filter((p) => p.status === "pending")
    .reduce((s, p) => s + Number(p.amount), 0);
  const netDepotPayable = Math.max(0, totalDepotBilled - totalApprovedPaid);

  const inTransitDepotOrders = (data?.depotOrders ?? []).filter((o) => o.status === "dispatched");

  return (
    <Shell title="CSA / Super Stockist" subtitle="Distributor orders • stock • dispatch">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard
          label="Pending Orders"
          value={String(pending.length)}
          tone="warning"
          onClick={() => navigate({ to: "/csa-report/$card", params: { card: "pending" } })}
        />
        <StatCard
          label="Distributors"
          value={String(data?.distributors.length ?? 0)}
          onClick={() => navigate({ to: "/csa-report/$card", params: { card: "distributors" } })}
        />
        <StatCard
          label="Stock Value"
          value={compactInr(stockValue)}
          tone="success"
          onClick={() => navigate({ to: "/csa-report/$card", params: { card: "stock" } })}
        />
        <StatCard
          label="Outstanding"
          value={compactInr(outstanding)}
          tone="danger"
          onClick={() => navigate({ to: "/csa-report/$card", params: { card: "outstanding" } })}
        />
      </div>

      <Tabs defaultValue="orders" className="mt-6">
        <TabsList>
          <TabsTrigger value="orders">Distributor Orders</TabsTrigger>
          <TabsTrigger value="depot">
            Depot Purchase
            {inTransitDepotOrders.length ? ` (${inTransitDepotOrders.length} In-Transit)` : ""}
          </TabsTrigger>
          <TabsTrigger value="godown">Godown Billing</TabsTrigger>

          <TabsTrigger value="stock">CSA Stock</TabsTrigger>
          <TabsTrigger value="invoices">Sales Invoices</TabsTrigger>
          <TabsTrigger value="purchaseinv">Purchase Invoices</TabsTrigger>

          <TabsTrigger value="delivery">
            Delivery Status
            {inTransitDepotOrders.length ? ` (${inTransitDepotOrders.length} Incoming)` : ""}
          </TabsTrigger>
          <TabsTrigger value="paymentin">
            Payment In{pendingPayments.length ? ` (${pendingPayments.length})` : ""}
          </TabsTrigger>
          <TabsTrigger value="paymentout">
            Payment Out{pendingOutgoing.length ? ` (${pendingOutgoing.length})` : ""}
          </TabsTrigger>
          <TabsTrigger value="ledger">Party Ledger</TabsTrigger>
          <TabsTrigger value="margin">Margin Budget</TabsTrigger>
        </TabsList>

        <TabsContent value="orders">
          <Section
            title="Primary Orders"
            action={
              <Button asChild size="sm">
                <Link to="/depot-purchase">Order from Master Depot</Link>
              </Button>
            }
          >
            <div className="divide-y divide-border/60">
              {orders.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">No primary orders yet.</p>
              ) : (
                orders.map((o) => (
                  <Link
                    key={o.id}
                    to="/primary-order/$orderId"
                    params={{ orderId: o.id }}
                    className="flex items-center justify-between gap-3 p-3 transition-colors hover:bg-muted/50"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {o.order_no} • {(o.distributors as { name: string } | null)?.name}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {(o.order_items ?? []).length} SKU •{" "}
                        {new Date(o.created_at).toLocaleDateString("en-IN")}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <span className="text-sm font-semibold tabular-nums">
                        {inr(o.total_amount)}
                      </span>
                      <Badge variant={o.status === "pending" ? "default" : "secondary"}>
                        {o.status}
                      </Badge>
                    </div>
                  </Link>
                ))
              )}
            </div>
          </Section>
        </TabsContent>

        <TabsContent value="depot">
          <Section
            title="Orders placed on Master Depot"
            action={
              <Button asChild size="sm">
                <Link to="/depot-purchase">New depot order</Link>
              </Button>
            }
          >
            <div className="divide-y divide-border/60">
              {(data?.depotOrders ?? []).length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">No depot orders yet.</p>
              ) : (
                (data?.depotOrders ?? []).map((o) => (
                  <div key={o.id} className="space-y-2 p-3 text-sm">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate font-medium">
                          {o.order_no} •{" "}
                          {(o.depots as { name: string } | null)?.name ?? "Master Depot"}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {(o.order_items ?? []).length} SKU •{" "}
                          {new Date(o.created_at).toLocaleDateString("en-IN")}
                          {o.notes ? ` • ${o.notes}` : ""}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-3">
                        <span className="font-semibold tabular-nums">{inr(o.total_amount)}</span>
                        <Badge
                          variant={
                            o.status === "dispatched"
                              ? "default"
                              : o.status === "delivered"
                                ? "secondary"
                                : o.status === "pending"
                                  ? "outline"
                                  : "destructive"
                          }
                        >
                          {o.status === "dispatched" ? "In-Transit" : o.status}
                        </Badge>
                      </div>
                    </div>

                    {o.status === "dispatched" ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/40 p-2.5">
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-primary">
                            Consignment in transit from Master Depot
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            Stock is reserved until you physically receive and accept the delivery
                            at your warehouse.
                          </p>
                        </div>
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            disabled={receiveDepotOrder.isPending}
                            onClick={() =>
                              receiveDepotOrder.mutate({ orderId: o.id, accept: true })
                            }
                          >
                            Accept Stock
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={receiveDepotOrder.isPending}
                            onClick={() =>
                              receiveDepotOrder.mutate({ orderId: o.id, accept: false })
                            }
                          >
                            Reject
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          </Section>
        </TabsContent>

        <TabsContent value="godown">
          <Section
            title="Godown Billing"
            action={
              <Button asChild size="sm">
                <Link to="/godown-sale">New godown bill</Link>
              </Button>
            }
          >
            <div className="divide-y divide-border/60">
              {godownOrders.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">No manual godown bills yet.</p>
              ) : (
                godownOrders.map((o) => (
                  <div key={o.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-medium">
                        {o.order_no} •{" "}
                        {(o.distributors as { name: string } | null)?.name ?? "Party"}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {(o.order_items ?? []).length} SKU •{" "}
                        {new Date(o.created_at).toLocaleDateString("en-IN")}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <span className="font-semibold tabular-nums">{inr(o.total_amount)}</span>
                      <Badge variant="secondary">{o.status}</Badge>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Section>
        </TabsContent>

        <TabsContent value="stock">
          <Section
            title="Warehouse Stock"
            action={
              <div className="flex gap-2">
                <Button asChild size="sm" variant="outline">
                  <Link to="/opening-stock">Opening stock</Link>
                </Button>
                <Button asChild size="sm" variant="outline">
                  <Link to="/stock-adjust">Adjust stock</Link>
                </Button>
              </div>
            }
          >
            <div className="p-3">
              <Input
                placeholder="Search product by name or SKU…"
                value={stockSearch}
                onChange={(e) => setStockSearch(e.target.value)}
              />
            </div>
            <div className="divide-y divide-border/60">
              {filteredStock.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">
                  {stockSearch
                    ? "No matching stock found."
                    : "No stock yet — add opening stock first."}
                </p>
              ) : (
                filteredStock.map((s) => {
                  const p = s.products as { name: string; sku?: string } | null;
                  const csaName = (s.csas as { name: string } | null)?.name;
                  return (
                    <div key={s.id} className="flex items-center justify-between p-3 text-sm">
                      <span>
                        {csaName ? (
                          <span className="mr-2 text-xs font-semibold text-primary/70">
                            [{csaName}]
                          </span>
                        ) : null}
                        {p?.name}
                        {p?.sku ? (
                          <span className="ml-2 text-xs text-muted-foreground">{p.sku}</span>
                        ) : null}
                      </span>
                      <span className="tabular-nums">{s.physical_qty - s.reserved_qty} pcs</span>
                    </div>
                  );
                })
              )}
            </div>
          </Section>
        </TabsContent>

        <TabsContent value="delivery" className="space-y-4">
          <Tabs defaultValue="incoming">
            <TabsList className="grid w-full grid-cols-2 sm:w-auto">
              <TabsTrigger value="incoming" className="gap-1.5 text-xs sm:text-sm">
                <Inbox className="size-4" />
                <span>Incoming from Depot</span>
                {inTransitDepotOrders.length > 0 && (
                  <Badge variant="default" className="ml-1 h-5 px-1.5 text-[10px]">
                    {inTransitDepotOrders.length}
                  </Badge>
                )}
              </TabsTrigger>
              <TabsTrigger value="outgoing" className="gap-1.5 text-xs sm:text-sm">
                <Truck className="size-4" />
                <span>Dispatches to Distributors</span>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="incoming" className="mt-4">
              <DeliveryList mode="csa-incoming" csaId={myCsaId} />
            </TabsContent>

            <TabsContent value="outgoing" className="mt-4">
              <DeliveryList
                mode="csa"
                csaId={myCsaId}
                action={
                  <Button asChild size="sm">
                    <Link to="/delivery-note" search={{ order: undefined }}>
                      Add LR / dispatch
                    </Link>
                  </Button>
                }
              />
            </TabsContent>
          </Tabs>
        </TabsContent>

        <TabsContent value="invoices">
          <Section title="Primary GST Invoices">
            <div className="divide-y divide-border/60">
              {(data?.invoices ?? []).length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">No primary invoices yet.</p>
              ) : (
                data!.invoices.map((i) => {
                  const ord = i.orders as {
                    order_no: string;
                    csa_id: string | null;
                    distributors: Record<string, string | null> | null;
                    order_items:
                      | {
                          id: string;
                          qty: number;
                          free_qty: number;
                          rate: number;
                          amount: number;
                          products: { name: string } | null;
                        }[]
                      | null;
                  } | null;
                  return (
                    <div key={i.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                      <div>
                        <p className="font-medium">{i.invoice_no}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {ord?.order_no} • {ord?.distributors?.["name"]} • CGST {inr(i.cgst)} •
                          SGST {inr(i.sgst)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold tabular-nums">{inr(i.net_amount)}</span>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            downloadInvoicePdf({
                              invoiceNo: i.invoice_no,
                              date: i.created_at,
                              seller: toParty(
                                (data?.csas ?? []).find((c) => c.id === ord?.csa_id),
                                "CSA / Super Stockist (Primary Sales)",
                                "Super Stockist",
                              ),
                              buyer: toParty(ord?.distributors, "Distributor", "Distributor"),
                              shipTo: toParty(
                                ord?.distributors,
                                "Distributor (Consignee)",
                                "Distributor",
                              ),
                              orderNo: ord?.order_no ?? null,
                              lines: (ord?.order_items ?? []).map((it) => ({
                                name: it.products?.name ?? "Item",
                                qty: it.qty,
                                freeQty: it.free_qty,
                                rate: Number(it.rate),
                                amount: Number(it.amount),
                                hsn: (it.products as any)?.hsn,
                                mrp: (it.products as any)?.mrp,
                              })),
                              discountAmount: Number((ord as any)?.discount_amount) || undefined,
                              taxable: Number(i.taxable_value),
                              cgst: Number(i.cgst),
                              sgst: Number(i.sgst),
                              net: Number(i.net_amount),
                            }).catch((e: Error) => toast.error(e.message))
                          }
                        >
                          <Download className="mr-1 size-3.5" /> PDF
                        </Button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </Section>
        </TabsContent>

        <TabsContent value="purchaseinv">
          <Section title="Purchase Invoices from Master Depot">
            <div className="divide-y divide-border/60">
              {(data?.purchaseInvoices ?? []).length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">No depot purchase invoices yet.</p>
              ) : (
                data!.purchaseInvoices.map((i) => {
                  const ord = i.orders as {
                    order_no: string;
                    csa_id: string | null;
                    depots: Record<string, string | null> | null;
                    order_items:
                      | {
                          id: string;
                          qty: number;
                          free_qty: number;
                          rate: number;
                          amount: number;
                          products: { name: string } | null;
                        }[]
                      | null;
                  } | null;
                  return (
                    <div key={i.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                      <div className="min-w-0">
                        <p className="font-medium">{i.invoice_no}</p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {ord?.order_no} • {ord?.depots?.["name"] ?? "Master Depot"} • CGST{" "}
                          {inr(i.cgst)} • SGST {inr(i.sgst)}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="font-semibold tabular-nums">{inr(i.net_amount)}</span>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            downloadInvoicePdf({
                              invoiceNo: i.invoice_no,
                              date: i.created_at,
                              seller: toParty(ord?.depots, "Master Depot", "Master Depot"),
                              buyer: toParty(
                                (data?.csas ?? []).find((c) => c.id === ord?.csa_id),
                                "CSA / Super Stockist",
                                "Super Stockist",
                              ),
                              shipTo: toParty(
                                (data?.csas ?? []).find((c) => c.id === ord?.csa_id),
                                "CSA (Consignee)",
                                "Super Stockist",
                              ),
                              orderNo: ord?.order_no ?? null,
                              lines: (ord?.order_items ?? []).map((it) => ({
                                name: it.products?.name ?? "Item",
                                qty: it.qty,
                                freeQty: it.free_qty,
                                rate: Number(it.rate),
                                amount: Number(it.amount),
                                hsn: (it.products as any)?.hsn,
                                mrp: (it.products as any)?.mrp,
                              })),
                              discountAmount: Number((ord as any)?.discount_amount) || undefined,
                              taxable: Number(i.taxable_value),
                              cgst: Number(i.cgst),
                              sgst: Number(i.sgst),
                              net: Number(i.net_amount),
                            }).catch((e: Error) => toast.error(e.message))
                          }
                        >
                          <Download className="mr-1 size-3.5" /> PDF
                        </Button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </Section>
        </TabsContent>

        <TabsContent value="paymentin">
          <Section
            title="Payments from Distributors"
            action={
              <Button asChild size="sm">
                <Link to="/payment-in" search={{ partyId: "" }}>
                  Manual Payment In
                </Link>
              </Button>
            }
          >
            <div className="divide-y divide-border/60">
              {(payments ?? []).length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">No distributor payments yet.</p>
              ) : (
                (payments ?? []).map((p) => (
                  <div key={p.id} className="space-y-2 p-3 text-sm">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate font-medium">
                          {(p.distributors as { name: string } | null)?.name ?? "Distributor"}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {new Date(p.created_at).toLocaleDateString("en-IN")} • {p.mode}
                          {p.reference ? ` • ${p.reference}` : ""} • entered by {p.created_role}
                        </p>
                        {p.notes ? (
                          <p className="text-[11px] text-muted-foreground">Remark: {p.notes}</p>
                        ) : null}
                      </div>
                      <div className="text-right">
                        <p className="font-semibold tabular-nums text-success">{inr(p.amount)}</p>
                        <Badge
                          variant={
                            p.status === "approved"
                              ? "default"
                              : p.status === "rejected"
                                ? "destructive"
                                : "secondary"
                          }
                        >
                          {p.status}
                        </Badge>
                      </div>
                    </div>
                    {p.status === "pending" ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          className="h-8 max-w-xs"
                          placeholder="Note (optional)"
                          value={payNote[p.id] ?? ""}
                          onChange={(e) => setPayNote((n) => ({ ...n, [p.id]: e.target.value }))}
                        />
                        <Button
                          size="sm"
                          disabled={reviewPayment.isPending}
                          onClick={() => reviewPayment.mutate({ id: p.id, approve: true })}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={reviewPayment.isPending}
                          onClick={() => reviewPayment.mutate({ id: p.id, approve: false })}
                        >
                          Reject
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          </Section>
        </TabsContent>

        <TabsContent value="paymentout" className="space-y-4">
          <Section
            title="Payment Out — to Master Depot (Company)"
            action={
              <Button asChild size="sm">
                <Link to="/payment-out">
                  <IndianRupee className="mr-1 size-3.5" /> Record Payment Out
                </Link>
              </Button>
            }
          >
            <div className="grid grid-cols-2 gap-2 border-b bg-muted/20 p-3 sm:grid-cols-4">
              <div className="rounded border bg-background p-2.5">
                <p className="text-[11px] text-muted-foreground">Total Invoiced (Depot)</p>
                <p className="text-sm font-semibold tabular-nums">{inr(totalDepotBilled)}</p>
              </div>
              <div className="rounded border bg-background p-2.5">
                <p className="text-[11px] text-muted-foreground">Paid & Approved</p>
                <p className="text-sm font-semibold tabular-nums text-success">
                  {inr(totalApprovedPaid)}
                </p>
              </div>
              <div className="rounded border bg-background p-2.5">
                <p className="text-[11px] text-muted-foreground">Pending Approval</p>
                <p className="text-sm font-semibold tabular-nums text-amber-600">
                  {inr(totalPendingPaid)}
                </p>
              </div>
              <div className="rounded border bg-background p-2.5">
                <p className="text-[11px] text-muted-foreground">Net Balance Payable</p>
                <p className="text-sm font-semibold tabular-nums text-destructive">
                  {inr(netDepotPayable)}
                </p>
              </div>
            </div>

            <div className="bg-muted/40 p-3 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Payments Sent to Master Depot
            </div>
            <div className="divide-y divide-border/60">
              {(outgoingPayments ?? []).length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">
                  No outgoing payments recorded yet. Click &quot;Record Payment Out&quot; above to
                  submit a payment to Master Depot.
                </p>
              ) : (
                (outgoingPayments ?? []).map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-medium">
                        {p.mode} • {inr(p.amount)}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {new Date(p.created_at).toLocaleDateString("en-IN")}
                        {p.reference ? ` • Ref: ${p.reference}` : ""}
                        {p.review_note ? ` • Note: ${p.review_note}` : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-semibold tabular-nums">{inr(p.amount)}</span>
                      <Badge
                        variant={
                          p.status === "approved"
                            ? "default"
                            : p.status === "rejected"
                              ? "destructive"
                              : "secondary"
                        }
                      >
                        {p.status === "pending"
                          ? "Pending Depot"
                          : p.status === "approved"
                            ? "Approved"
                            : "Rejected"}
                      </Badge>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Section>

          <Section title="Bills Payable to Master Depot">
            <div className="divide-y divide-border/60">
              {(data?.purchaseInvoices ?? []).length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">No depot purchase bills yet.</p>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-3 bg-muted/40 p-3 text-sm">
                    <span className="font-medium">Total Invoiced Amount</span>
                    <span className="font-semibold tabular-nums">{inr(totalDepotBilled)}</span>
                  </div>
                  {(data?.purchaseInvoices ?? []).map((i) => {
                    const o = i.orders as {
                      order_no: string;
                      depots: { name: string } | null;
                    } | null;
                    return (
                      <div
                        key={i.id}
                        className="flex items-center justify-between gap-3 p-3 text-sm"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium">{i.invoice_no}</p>
                          <p className="text-[11px] text-muted-foreground">
                            {o?.depots?.name ?? "Master Depot"} • {o?.order_no ?? "—"} •{" "}
                            {new Date(i.created_at).toLocaleDateString("en-IN")}
                          </p>
                        </div>
                        <span className="shrink-0 font-semibold tabular-nums">
                          {inr(i.net_amount)}
                        </span>
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          </Section>
        </TabsContent>

        <TabsContent value="margin">
          <MarginBudget
            csaIds={myCsaId ? [myCsaId] : null}
            distributorIds={[]}
            title="My margin budget"
          />
        </TabsContent>

        <TabsContent value="ledger">
          <Section
            title="Party-wise ledger"
            action={
              <Button asChild size="sm" variant="outline">
                <Link to="/party-ledger">All parties</Link>
              </Button>
            }
          >
            <div className="p-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={ledgerSearch}
                  onChange={(e) => setLedgerSearch(e.target.value)}
                  placeholder="Search distributor..."
                  className="pl-9 h-9"
                />
              </div>
            </div>
            <div className="divide-y divide-border/60">
              {ledgerParties.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">No distributor ledgers yet.</p>
              ) : (
                ledgerParties.map((p) => (
                  <Link
                    key={p.id}
                    to="/party-ledger/$type/$id"
                    params={{ type: p.type, id: p.id }}
                    className="flex items-center justify-between gap-3 p-3 text-sm transition-colors hover:bg-muted/50"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">{p.name}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {p.area} • Billed {inr(p.billed)} • Received {inr(p.received)}
                      </p>
                    </div>
                    <span className="shrink-0 font-semibold tabular-nums">{inr(p.balance)}</span>
                  </Link>
                ))
              )}
            </div>
          </Section>
        </TabsContent>
      </Tabs>
    </Shell>
  );
}
