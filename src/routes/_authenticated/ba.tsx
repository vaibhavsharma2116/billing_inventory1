import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BarChart3, Boxes, CalendarDays, Download, MapPin, PackagePlus, ShoppingBag, Check, ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { useMe } from "@/hooks/useAuth";
import { LeaveApply } from "@/components/sfa/LeaveApply";
import { Shell, StatCard, Section } from "@/components/sfa/Shell";
import { usePager } from "@/components/sfa/Pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { inr, exactInr } from "@/lib/sfa";
import { downloadReportPdf } from "@/lib/report-pdf";
import { getPosition, useLocationTracking, reverseGeocode } from "@/hooks/useLocationTracking";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import {
  useWorkingHours,
  WorkingHoursBanner,
  NineHourCompletionDialog,
} from "@/components/sfa/WorkingHoursTracker";

export const Route = createFileRoute("/_authenticated/ba")({
  head: () => ({
    meta: [
      { title: "Beauty Advisor Counter — POPPiK SFA" },
      { name: "description", content: "Store check-in with GPS, daily sales entry, purchase stock-in and opening stock for beauty advisors." },
      { property: "og:title", content: "Beauty Advisor Counter — POPPiK SFA" },
      { property: "og:description", content: "GPS check-in, mandatory daily sales entry and counter stock management." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: BaPage,
});

const today = () => new Date().toISOString().slice(0, 10);

function BaPage() {
  const { data: me } = useMe();
  const qc = useQueryClient();
  const userId = me?.profile?.id;
  const retailerId = (me?.profile as { retailer_id?: string | null } | undefined)?.retailer_id ?? null;

  const [saleProduct, setSaleProduct] = useState("");
  const [saleProductOpen, setSaleProductOpen] = useState(false);
  const [saleQty, setSaleQty] = useState("1");
  const [saleRate, setSaleRate] = useState("");
  const [saleNote, setSaleNote] = useState("");

  const [inProduct, setInProduct] = useState("");
  const [inProductOpen, setInProductOpen] = useState(false);
  const [inQty, setInQty] = useState("");
  const [inRef, setInRef] = useState("");
  const [inKind, setInKind] = useState<"purchase" | "opening">("purchase");

  const [showNilDialog, setShowNilDialog] = useState(false);
  const [nilReason, setNilReason] = useState("");

  const { data, isLoading: dayLoading } = useQuery({
    queryKey: ["ba-day", userId, retailerId],
    enabled: !!userId,
    queryFn: async () => {
      const monthStart = today().slice(0, 8) + "01";
      const [attendance, products, stock, sales, moves, outlet, target] = await Promise.all([
        supabase.from("attendance").select("*").eq("user_id", userId!).eq("work_date", today()).maybeSingle(),
        supabase.from("products").select("id, name, sku, mrp").order("name"),
        supabase.from("ba_stock").select("id, product_id, qty, products(name, sku)").eq("ba_id", userId!),
        supabase
          .from("ba_sales")
          .select("id, qty, rate, amount, notes, created_at, products(name)")
          .eq("ba_id", userId!)
          .eq("sale_date", today())
          .order("created_at", { ascending: false }),
        supabase
          .from("ba_stock_moves")
          .select("id, kind, qty, reference, created_at, products(name)")
          .eq("ba_id", userId!)
          .order("created_at", { ascending: false })
          .limit(15),
        retailerId
          ? supabase.from("retailers").select("name, city, address").eq("id", retailerId).maybeSingle()
          : Promise.resolve({ data: null }),
        supabase
          .from("targets")
          .select("daily_target_amount")
          .eq("user_id", userId!)
          .eq("period_month", monthStart)
          .maybeSingle(),
      ]);
      return {
        attendance: attendance.data,
        products: products.data ?? [],
        stock: stock.data ?? [],
        sales: sales.data ?? [],
        moves: moves.data ?? [],
        outlet: outlet.data as { name: string; city: string | null; address: string | null } | null,
        dailyTarget: Number(target.data?.daily_target_amount ?? 0),
      };
    },
  });

  const products = data?.products ?? [];
  const stock = data?.stock ?? [];
  const sales = data?.sales ?? [];
  const salesValue = sales.reduce((s, r) => s + Number(r.amount), 0);
  const salesUnits = sales.reduce((s, r) => s + Number(r.qty), 0);
  const outlet = data?.outlet ?? null;
  const dailyTarget = Number(data?.dailyTarget ?? 0);
  const dailyAchievement = dailyTarget > 0 ? Math.min(100, Math.round((salesValue / dailyTarget) * 100)) : 0;
  const stockUnits = stock.reduce((s, r) => s + Number(r.qty), 0);
  const checkedIn = !!data?.attendance?.punch_in && !data?.attendance?.punch_out;
  const workHours = useWorkingHours({
    punchIn: data?.attendance?.punch_in,
    punchOut: data?.attendance?.punch_out,
    userId,
  });
  const { last: livePoint, error: gpsError } = useLocationTracking(checkedIn, userId);

  const qtyOf = (productId: string) => Number(stock.find((s) => s.product_id === productId)?.qty ?? 0);

  const { paged: pagedStock, bar: stockBar } = usePager(stock, 5);
  const { paged: pagedMoves, bar: movesBar } = usePager(data?.moves ?? [], 5);

  const downloadStockStatement = () => {
    downloadReportPdf({
      fileName: `counter-stock-statement-${today()}.pdf`,
      title: "Counter Stock Statement",
      ...(outlet
        ? { subtitle: `${outlet.name}${outlet.city ? ` • ${outlet.city}` : ""}` }
        : {}),
      meta: [
        `Date: ${new Date().toLocaleDateString("en-IN")}`,
        `BA: ${me?.profile?.full_name || "-"}`,
        `Total units: ${stockUnits}`,
      ],
      tables: [
        {
          title: "Counter Stock",
          head: ["Product", "SKU", "Qty"],
          rows: stock.map((s) => [
            (s.products as { name: string } | null)?.name ?? "-",
            (s.products as { sku: string } | null)?.sku ?? "-",
            s.qty,
          ]),
        },
      ],
    });
  };


  const attend = useMutation({
    mutationFn: async ({ kind, note }: { kind: "in" | "out"; note?: string }) => {
      if (kind === "out" && sales.length === 0 && !note) {
        throw new Error("Please enter today's sales before check-out, or provide a zero-sale reason.");
      }
      let pos: GeolocationPosition;
      try {
        pos = await getPosition();
      } catch (e) {
        throw new Error(
          `${(e as Error).message}. Please turn GPS on and allow location access to ${kind === "in" ? "check in" : "check out"}.`,
        );
      }
      const label = await reverseGeocode(pos.coords.latitude, pos.coords.longitude);
      const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      const attData = { ...coords, ...(label ? { location_label: label } : {}) };
      if (kind === "in") {
        const { data: existing, error: exErr } = await supabase
          .from("attendance")
          .select("id, punch_in, punch_out")
          .eq("user_id", userId!)
          .eq("work_date", today())
          .maybeSingle();
        if (exErr) throw exErr;
        if (existing?.punch_out) {
          throw new Error("Today's attendance is already closed.");
        }
        if (existing?.punch_in) {
          await supabase.from("location_pings").insert({ user_id: userId!, work_date: today(), ...coords });
          return { alreadyIn: true as const };
        }
        const { error } = await supabase.from("attendance").upsert(
          { user_id: userId!, work_date: today(), punch_in: new Date().toISOString(), ...attData },
          { onConflict: "user_id,work_date" },
        );
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from("attendance")
          .update({ punch_out: new Date().toISOString(), ...attData, checkout_note: note || null })
          .eq("user_id", userId!)
          .eq("work_date", today());
        if (error) throw error;
      }
      await supabase.from("location_pings").insert({ user_id: userId!, work_date: today(), ...coords });
      return { alreadyIn: false as const };
    },
    onSuccess: (res, args) => {
      toast.success(
        res?.alreadyIn
          ? "Already checked in today — original in-time preserved"
          : args.kind === "in"
            ? "Checked in at store"
            : "Checked out — have a good day!",
      );
      setShowNilDialog(false);
      setNilReason("");
      qc.invalidateQueries({ queryKey: ["ba-day"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const handleCheckOut = () => {
    if (checkedIn && sales.length === 0) {
      setShowNilDialog(true);
    } else {
      attend.mutate({ kind: checkedIn ? "out" : "in" });
    }
  };

  const applyStock = async (productId: string, nextQty: number) => {
    const existing = stock.find((s) => s.product_id === productId);
    if (existing) {
      const { error } = await supabase.from("ba_stock").update({ qty: nextQty }).eq("id", existing.id);
      if (error) throw error;
    } else {
      const { error } = await supabase
        .from("ba_stock")
        .insert({ ba_id: userId!, retailer_id: retailerId, product_id: productId, qty: nextQty });
      if (error) throw error;
    }
  };

  const addSale = useMutation({
    mutationFn: async () => {
      if (!checkedIn) throw new Error("Check in at the store before entering sales.");
      if (!saleProduct) throw new Error("Select a product");
      const qty = Number(saleQty);
      const rate = Number(saleRate || 0);
      if (!qty || qty <= 0) throw new Error("Enter a valid quantity");
      const available = qtyOf(saleProduct);
      if (qty > available) throw new Error(`Only ${available} pcs available in counter stock`);
      const { error } = await supabase.from("ba_sales").insert({
        ba_id: userId!,
        retailer_id: retailerId,
        product_id: saleProduct,
        sale_date: today(),
        qty,
        rate,
        amount: qty * rate,
        notes: saleNote || null,
      });
      if (error) throw error;
      await supabase.from("ba_stock_moves").insert({
        ba_id: userId!,
        retailer_id: retailerId,
        product_id: saleProduct,
        kind: "sale",
        qty: -qty,
        notes: saleNote || null,
      });
      await applyStock(saleProduct, available - qty);
    },
    onSuccess: () => {
      toast.success("Sale recorded");
      setSaleProduct("");
      setSaleQty("1");
      setSaleRate("");
      setSaleNote("");
      qc.invalidateQueries({ queryKey: ["ba-day"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const addStock = useMutation({
    mutationFn: async () => {
      if (!inProduct) throw new Error("Select a product");
      const qty = Number(inQty);
      if (!qty || qty <= 0) throw new Error("Enter a valid quantity");
      const current = qtyOf(inProduct);
      const next = inKind === "opening" ? qty : current + qty;
      const { error } = await supabase.from("ba_stock_moves").insert({
        ba_id: userId!,
        retailer_id: retailerId,
        product_id: inProduct,
        kind: inKind,
        qty: inKind === "opening" ? qty - current : qty,
        reference: inRef || null,
      });
      if (error) throw error;
      await applyStock(inProduct, next);
    },
    onSuccess: () => {
      toast.success(inKind === "opening" ? "Opening stock saved" : "Stock added to counter");
      setInProduct("");
      setInQty("");
      setInRef("");
      qc.invalidateQueries({ queryKey: ["ba-day"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const greeting = new Date().getHours() < 12 ? "Good Morning" : new Date().getHours() < 17 ? "Good Afternoon" : "Good Evening";

  return (
    <Shell
      mobile
      title={`${greeting}, ${me?.profile?.full_name || "Beauty Advisor"}`}
      subtitle={`${outlet ? `${outlet.name}${outlet.city ? ` • ${outlet.city}` : ""} — ` : ""}${new Date().toDateString()}`}
      nav={[
        { to: "/ba", label: "Counter", icon: CalendarDays },
        { to: "/order-booking", label: "Book Order", icon: ShoppingBag },
        { to: "/ba-report", label: "Reports", icon: BarChart3 },
      ]}
    >
      <div className="rounded-2xl bg-[image:var(--gradient-brand)] p-5 text-primary-foreground shadow-[var(--shadow-lift)]">
        <p className="text-xs uppercase tracking-[0.2em] opacity-70">
          {outlet ? outlet.name : "Today's Counter Sale"}
        </p>
        {outlet ? <p className="text-[11px] opacity-70">Assigned outlet • Today's counter sale</p> : null}
        <p className="text-3xl font-semibold">{inr(salesValue)}</p>
        <p className="mt-1 text-sm opacity-80">
          {salesUnits} pcs sold • {sales.length} entries
        </p>
        <div className="mt-3 flex items-center justify-between text-sm">
          <span>
            Daily target {dailyTarget > 0 ? inr(dailyTarget) : "not assigned"}
          </span>
          {dailyTarget > 0 ? <span>{dailyAchievement}% achieved</span> : null}
        </div>
        {dailyTarget > 0 ? (
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-primary-foreground/20">
            <div className="h-full rounded-full bg-primary-foreground" style={{ width: `${dailyAchievement}%` }} />
          </div>
        ) : null}
        <WorkingHoursBanner state={workHours} />
        <div className="mt-4 flex gap-2">
          <Button
            variant="secondary"
            className="flex-1"
            disabled={dayLoading || attend.isPending || !!data?.attendance?.punch_out}
            onClick={handleCheckOut}
          >
            {dayLoading
              ? "Loading attendance…"
              : data?.attendance?.punch_out
                ? "Day closed"
                : checkedIn
                  ? "Check Out (GPS)"
                  : "Check In at Store (GPS)"}
          </Button>
        </div>
        {checkedIn && sales.length === 0 ? (
          <p className="mt-2 text-xs opacity-90">0 sales today. You can still check out by providing a reason.</p>
        ) : null}
      </div>

      {checkedIn && (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-border bg-card p-3 text-xs">
          <MapPin className={`mt-0.5 h-4 w-4 shrink-0 ${gpsError ? "text-destructive" : "text-primary"}`} />
          <div className="min-w-0">
            <p className="font-medium">{gpsError ? "GPS signal lost" : "Store location tracking on"}</p>
            <p className="break-words text-muted-foreground">
              {gpsError
                ? `${gpsError}. Keep GPS on until check-out.`
                : livePoint
                  ? `${livePoint.lat.toFixed(5)}, ${livePoint.lng.toFixed(5)} · updated ${new Date(livePoint.at).toLocaleTimeString()}`
                  : "Acquiring GPS position…"}
            </p>
          </div>
        </div>
      )}

      <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
        <StatCard label="Sale Value" value={inr(salesValue)} tone="primary" />
        <StatCard label="Units Sold" value={String(salesUnits)} tone="success" />
        <StatCard label="Counter Stock" value={String(stockUnits)} tone="warning" />
      </div>

      <Tabs defaultValue="sale" className="mt-4">
        <TabsList>
          <TabsTrigger value="sale">Daily Sale</TabsTrigger>
          <TabsTrigger value="stock">Stock In</TabsTrigger>
        </TabsList>

        <TabsContent value="sale" className="mt-3 space-y-3">
          <div className="space-y-3 rounded-2xl border border-border bg-card p-4">
            <div className="space-y-1.5">
              <Label>Product</Label>
              <Popover open={saleProductOpen} onOpenChange={setSaleProductOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    role="combobox"
                    aria-expanded={saleProductOpen}
                    className="w-full justify-between font-normal"
                  >
                    {saleProduct
                      ? products.find((p) => p.id === saleProduct)?.name
                      : "Select product..."}
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[calc(100vw-32px)] sm:w-[350px] p-0" align="start">
                  <Command>
                    <CommandInput placeholder="Search product..." />
                    <CommandList>
                      <CommandEmpty>No product found.</CommandEmpty>
                      <CommandGroup>
                        {products.map((p) => (
                          <CommandItem
                            key={p.id}
                            value={`${p.id}:::${p.name}:::${p.sku || ""}`}
                            onSelect={(currentValue) => {
                              const id = currentValue.split(":::")[0] || "";
                              setSaleProduct(id === saleProduct ? "" : id);
                              if (id && id !== saleProduct) {
                                const prod = products.find((x) => x.id === id);
                                setSaleRate(String(prod?.mrp ?? ""));
                              }
                              setSaleProductOpen(false);
                            }}
                          >
                            <Check
                              className={cn(
                                "mr-2 h-4 w-4",
                                saleProduct === p.id ? "opacity-100" : "opacity-0"
                              )}
                            />
                            {p.name} · {qtyOf(p.id)} pcs
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Quantity</Label>
                <Input type="number" min="1" value={saleQty} onChange={(e) => setSaleQty(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Rate (₹)</Label>
                <Input type="number" min="0" value={saleRate} onChange={(e) => setSaleRate(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Remark (optional)</Label>
              <Textarea rows={2} value={saleNote} onChange={(e) => setSaleNote(e.target.value)} />
            </div>
            <Button className="w-full" disabled={addSale.isPending} onClick={() => addSale.mutate()}>
              <ShoppingBag className="size-4" /> Record Sale
            </Button>
          </div>

          <Section title="Today's Sales Entries">
            <div className="divide-y divide-border/60">
              {sales.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">No sales entered yet today.</p>
              ) : (
                sales.map((s) => (
                  <div key={s.id} className="flex items-center justify-between gap-2 p-3 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{(s.products as { name: string } | null)?.name}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {s.qty} pcs × {exactInr(s.rate)}
                        {s.notes ? ` • ${s.notes}` : ""}
                      </p>
                    </div>
                    <span className="shrink-0 tabular-nums font-semibold">{inr(s.amount)}</span>
                  </div>
                ))
              )}
            </div>
          </Section>
        </TabsContent>

        <TabsContent value="stock" className="mt-3 space-y-3">
          <div className="space-y-3 rounded-2xl border border-border bg-card p-4">
            <div className="space-y-1.5">
              <Label>Entry type</Label>
              <Select value={inKind} onValueChange={(v) => setInKind(v as "purchase" | "opening")}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="purchase">Purchase / Stock In</SelectItem>
                  <SelectItem value="opening">Opening Stock (set balance)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Product</Label>
              <Popover open={inProductOpen} onOpenChange={setInProductOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    role="combobox"
                    aria-expanded={inProductOpen}
                    className="w-full justify-between font-normal"
                  >
                    {inProduct
                      ? products.find((p) => p.id === inProduct)?.name
                      : "Select product..."}
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[calc(100vw-32px)] sm:w-[350px] p-0" align="start">
                  <Command>
                    <CommandInput placeholder="Search product..." />
                    <CommandList>
                      <CommandEmpty>No product found.</CommandEmpty>
                      <CommandGroup>
                        {products.map((p) => (
                          <CommandItem
                            key={p.id}
                            value={`${p.id}:::${p.name}:::${p.sku || ""}`}
                            onSelect={(currentValue) => {
                              const id = currentValue.split(":::")[0] || "";
                              setInProduct(id === inProduct ? "" : id);
                              setInProductOpen(false);
                            }}
                          >
                            <Check
                              className={cn(
                                "mr-2 h-4 w-4",
                                inProduct === p.id ? "opacity-100" : "opacity-0"
                              )}
                            />
                            {p.name} · {qtyOf(p.id)} pcs
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>{inKind === "opening" ? "Opening qty" : "Received qty"}</Label>
                <Input type="number" min="1" value={inQty} onChange={(e) => setInQty(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Invoice / Ref</Label>
                <Input value={inRef} onChange={(e) => setInRef(e.target.value)} placeholder="INV-1024" />
              </div>
            </div>
            <Button className="w-full" disabled={addStock.isPending} onClick={() => addStock.mutate()}>
              <PackagePlus className="size-4" /> {inKind === "opening" ? "Save Opening Stock" : "Add Stock"}
            </Button>
          </div>

          <Section
            title="Counter Stock"
            action={
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={downloadStockStatement}>
                  <Download className="mr-1 size-3.5" /> Statement
                </Button>
                <Button asChild size="sm" variant="outline">
                  <Link to="/opening-stock">Opening stock</Link>
                </Button>
                <Button asChild size="sm" variant="outline">
                  <Link to="/stock-adjust">Adjust stock</Link>
                </Button>
              </div>
            }
          >
            <div className="divide-y divide-border/60">
              {stock.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">No stock yet. Add opening stock to start.</p>
              ) : (
                pagedStock.map((s) => (
                  <div key={s.id} className="flex items-center justify-between gap-2 p-3 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{(s.products as { name: string } | null)?.name}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {(s.products as { sku: string } | null)?.sku}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 font-semibold ${Number(s.qty) === 0 ? "text-destructive" : Number(s.qty) <= 5 ? "text-warning" : "text-success"}`}
                    >
                      {s.qty} pcs
                    </span>
                  </div>
                ))
              )}
            </div>
            {stockBar}
          </Section>

          <Section title="Recent Stock Movements">
            <div className="divide-y divide-border/60">
              {(data?.moves ?? []).length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">No movements yet.</p>
              ) : (
                pagedMoves.map((m) => (
                  <div key={m.id} className="flex items-center justify-between gap-2 p-3 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{(m.products as { name: string } | null)?.name}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {new Date(m.created_at).toLocaleString()}
                        {m.reference ? ` • ${m.reference}` : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Badge variant="secondary">{m.kind}</Badge>
                      <span className={`tabular-nums ${m.qty < 0 ? "text-destructive" : "text-success"}`}>
                        {m.qty > 0 ? `+${m.qty}` : m.qty}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
            {movesBar}
          </Section>
        </TabsContent>
      </Tabs>

      <div className="mt-4 flex items-center gap-2 rounded-xl border border-border bg-card p-3 text-xs text-muted-foreground">
        <Boxes className="size-4 shrink-0 text-primary" />
        Sales entries reduce counter stock automatically; purchases and opening stock increase it.
      </div>
      <LeaveApply userId={userId} isBa={true} />
      {/* Nil Sales Check-out Dialog */}
      <Dialog open={showNilDialog} onOpenChange={setShowNilDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Zero Sales Check-Out</DialogTitle>
            <DialogDescription>
              You haven't recorded any sales today. Please provide a reason to close your day.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label>Reason (Required)</Label>
              <Textarea
                placeholder="E.g., Store was closed, No footfall..."
                value={nilReason}
                onChange={(e) => setNilReason(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowNilDialog(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => attend.mutate({ kind: "out", note: nilReason })}
              disabled={!nilReason.trim() || attend.isPending}
            >
              Submit & Check Out
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <NineHourCompletionDialog
        state={workHours}
        onPunchOut={handleCheckOut}
        isPending={attend.isPending}
        actionLabel="Check Out (GPS)"
      />
    </Shell>
  );
}
