import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  getBusinessManagerOverview,
  type BusinessManagerOverviewResult,
} from "@/lib/visit-tracking.functions";
import { useMe, roleLabel, type AppRole } from "@/hooks/useAuth";
import { Section, StatCard } from "@/components/sfa/Shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { downloadReportExcel, downloadReportPdf, rs } from "@/lib/report-pdf";
import { compactInr, inr } from "@/lib/sfa";
import { Download, FileSpreadsheet, Globe, Search, Star } from "lucide-react";

const fmtTime = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })
    : "—";

const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN") : "—";

const fmtTotalHours = (mins: number) =>
  mins > 0 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : "0h";

export function useBusinessManagerOverviewData(from: string, to: string, enabled: boolean) {
  const { data: me } = useMe();
  const fetchBm = useServerFn(getBusinessManagerOverview);
  return useQuery<BusinessManagerOverviewResult>({
    queryKey: ["business-manager-overview", me?.profile?.id ?? null, from, to],
    enabled: enabled && !!me?.profile?.id,
    queryFn: () => fetchBm({ data: { from, to } }),
  });
}

export function AllIndiaOverviewPanel({
  data,
  isLoading,
  error,
  from,
  to,
}: {
  data: BusinessManagerOverviewResult | undefined;
  isLoading: boolean;
  error: Error | null;
  from: string;
  to: string;
}) {
  const [search, setSearch] = useState("");
  const regions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.allIndia.regions ?? []).filter(
      (r) => !q || r.state.toLowerCase().includes(q),
    );
  }, [data?.allIndia.regions, search]);

  const ai = data?.allIndia;

  const exportRegions = (kind: "pdf" | "excel") => {
    if (!ai) return;
    const payload = {
      fileName: `all-india-business-report-${from}-to-${to}.pdf`,
      title: "All India Sales & Location Overview",
      subtitle: `Period: ${fmtDate(from)} → ${fmtDate(to)}`,
      meta: [
        `Distributors: ${ai.totalDistributors} • CSAs: ${ai.totalCsas} • Retailers: ${ai.totalRetailers} • Active Field Team: ${ai.activeFieldTeam}`,
        `Secondary Sales: ${rs(ai.secondarySales)} (${ai.secondaryCount} orders) • Primary Sales: ${rs(ai.primarySales)} (${ai.primaryCount} orders)`,
        `BA Counter Sales: ${rs(ai.baSales)} • Collections: ${rs(ai.collections)} • Market Visits: ${ai.totalVisits}`,
      ],
      tables: [
        {
          title: "State-Region Breakdown",
          head: [
            "State / Location",
            "Distributors",
            "Retailers",
            "Secondary Sales",
            "Primary Sales",
            "BA Sales",
            "Collections",
            "Visits",
            "Outstanding",
            "Team",
          ],
          align: [
            "left",
            "right",
            "right",
            "right",
            "right",
            "right",
            "right",
            "right",
            "right",
            "right",
          ] as ("left" | "right")[],
          rows: regions.map((r) => [
            r.state,
            String(r.distributors),
            String(r.retailers),
            rs(r.secondarySales),
            rs(r.primarySales),
            rs(r.baSales),
            rs(r.collections),
            String(r.visits),
            rs(r.outstanding),
            String(r.activeTeam),
          ]),
        },
      ],
    };
    const fn = kind === "excel" ? downloadReportExcel : downloadReportPdf;
    fn(payload).catch((e: Error) => toast.error(e.message));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-primary/25 bg-primary/5 px-3 py-2 text-xs">
        <span className="flex items-center gap-1.5 font-medium text-primary">
          <Globe className="size-4" />
          All India Executive Scope Active — sabhi states, locations, teams, distributors & CSAs shamil hain
        </span>
        <span className="text-muted-foreground">
          {ai?.totalDistributors ?? 0} Distributors · {ai?.totalCsas ?? 0} CSAs ·{" "}
          {ai?.totalRetailers ?? 0} Retailers · {ai?.activeFieldTeam ?? 0} Field Team
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <StatCard
          label="All India Secondary"
          value={compactInr(ai?.secondarySales ?? 0)}
          tone="success"
          hint={`${ai?.secondaryCount ?? 0} orders`}
        />
        <StatCard
          label="All India Primary"
          value={compactInr(ai?.primarySales ?? 0)}
          tone="primary"
          hint={`${ai?.primaryCount ?? 0} orders`}
        />
        <StatCard
          label="BA Counter Sales"
          value={compactInr(ai?.baSales ?? 0)}
          tone="primary"
          hint="All India BAs"
        />
        <StatCard
          label="Collections"
          value={compactInr(ai?.collections ?? 0)}
          tone="warning"
          hint="Period total"
        />
        <StatCard
          label="Market Visits"
          value={String(ai?.totalVisits ?? 0)}
          hint="Shop + Dist/CSA"
        />
        <StatCard
          label="Total Outstanding"
          value={compactInr((ai?.distOutstanding ?? 0) + (ai?.retailerOutstanding ?? 0))}
          tone="danger"
          hint={`Dist ${compactInr(ai?.distOutstanding ?? 0)}`}
        />
      </div>

      <Section
        title={`State / Location-wise Sales Breakdown (${regions.length})`}
        action={
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              onClick={() => exportRegions("excel")}
              disabled={!regions.length}
            >
              <FileSpreadsheet className="mr-1 size-3.5" /> Excel
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => exportRegions("pdf")}
              disabled={!regions.length}
            >
              <Download className="mr-1 size-3.5" /> PDF
            </Button>
          </div>
        }
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="relative min-w-[220px] max-w-sm flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
            <Input
              className="h-8 pl-8 text-xs"
              placeholder="Search state / city…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        {isLoading ? (
          <p className="py-6 text-sm text-muted-foreground">Loading All India overview…</p>
        ) : error ? (
          <p className="py-4 text-sm text-destructive">{error.message}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                  <th className="px-2 py-2 font-medium">State / Location</th>
                  <th className="px-2 py-2 text-right font-medium">Dist</th>
                  <th className="px-2 py-2 text-right font-medium">Retailers</th>
                  <th className="px-2 py-2 text-right font-medium">Secondary</th>
                  <th className="px-2 py-2 text-right font-medium">Primary</th>
                  <th className="px-2 py-2 text-right font-medium">BA Sales</th>
                  <th className="px-2 py-2 text-right font-medium">Collections</th>
                  <th className="px-2 py-2 text-right font-medium">Visits</th>
                  <th className="px-2 py-2 text-right font-medium">Outstanding</th>
                  <th className="px-2 py-2 text-right font-medium">Team</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {regions.map((r) => (
                  <tr key={r.state}>
                    <td className="px-2 py-2 font-medium">{r.state}</td>
                    <td className="px-2 py-2 text-right">{r.distributors}</td>
                    <td className="px-2 py-2 text-right">{r.retailers}</td>
                    <td className="px-2 py-2 text-right font-semibold text-success">
                      {inr(r.secondarySales)}
                    </td>
                    <td className="px-2 py-2 text-right font-medium">{inr(r.primarySales)}</td>
                    <td className="px-2 py-2 text-right font-medium">{inr(r.baSales)}</td>
                    <td className="px-2 py-2 text-right">{inr(r.collections)}</td>
                    <td className="px-2 py-2 text-right">{r.visits}</td>
                    <td className="px-2 py-2 text-right text-destructive">
                      {inr(r.outstanding)}
                    </td>
                    <td className="px-2 py-2 text-right">{r.activeTeam}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}

export function OfficeStaffPanel({
  data,
  isLoading,
  error,
  from,
  to,
}: {
  data: BusinessManagerOverviewResult | undefined;
  isLoading: boolean;
  error: Error | null;
  from: string;
  to: string;
}) {
  const [view, setView] = useState<"daily" | "scorecard">("daily");
  const [search, setSearch] = useState("");
  const [empFilter, setEmpFilter] = useState("all");

  const office = data?.office;
  const employees = office?.employees ?? [];
  const dailyLogs = office?.dailyLogs ?? [];

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return dailyLogs.filter((l) => {
      if (empFilter !== "all" && l.userId !== empFilter) return false;
      if (!q) return true;
      return [l.name, l.designation, l.checkoutNote, l.ratingNote].some((v) =>
        v.toLowerCase().includes(q),
      );
    });
  }, [dailyLogs, search, empFilter]);

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    return employees.filter((e) => {
      if (empFilter !== "all" && e.userId !== empFilter) return false;
      if (!q) return true;
      return [e.name, e.designation, e.role, e.lastCheckoutNote].some((v) =>
        v.toLowerCase().includes(q),
      );
    });
  }, [employees, search, empFilter]);

  const exportOffice = (kind: "pdf" | "excel") => {
    const payload = {
      fileName: `office-staff-attendance-work-${from}-to-${to}.pdf`,
      title: "Office Staff Attendance & Work Report",
      subtitle: `${fmtDate(from)} → ${fmtDate(to)}`,
      meta: [
        `Office Staff: ${office?.totalStaff ?? 0} • Working Today: ${office?.workingToday ?? 0} • Attendance Entries: ${office?.presentInRangeDays ?? 0}`,
        `Tasks Done: ${office?.tasksDone ?? 0} / ${office?.tasksAssigned ?? 0}`,
      ],
      tables: [
        {
          title: "Office Daily Attendance & Work",
          head: [
            "Date",
            "Employee",
            "In Time",
            "Out Time",
            "Hours",
            "Tasks Done",
            "Rating",
            "Work Summary Note",
          ],
          align: [
            "left",
            "left",
            "left",
            "left",
            "right",
            "right",
            "right",
            "left",
          ] as ("left" | "right")[],
          rows: filteredLogs.map((l) => [
            fmtDate(l.workDate),
            l.name,
            fmtTime(l.punchIn),
            fmtTime(l.punchOut),
            l.hoursLabel,
            `${l.tasksDone}/${l.tasksTotal}`,
            l.ratingStars ? `${l.ratingStars}/5` : "—",
            l.checkoutNote || "—",
          ]),
        },
        {
          title: "Office Staff Scorecard",
          head: [
            "Employee",
            "Role",
            "Present Days",
            "Total Hours",
            "Tasks",
            "Avg Rating",
            "Module Entries",
            "Last Work Note",
          ],
          align: [
            "left",
            "left",
            "right",
            "right",
            "right",
            "right",
            "right",
            "left",
          ] as ("left" | "right")[],
          rows: filteredEmployees.map((e) => [
            e.name,
            roleLabel[e.role as AppRole] ?? e.role,
            String(e.presentDays),
            fmtTotalHours(e.totalMinutes),
            `${e.tasksDone}/${e.tasksAssigned}`,
            e.avgStars != null ? `${e.avgStars}/5` : "—",
            String(
              e.influencerCount +
                e.baAppointmentCount +
                e.socialCount +
                e.complianceCount +
                e.barcodeCount,
            ),
            e.lastCheckoutNote || "—",
          ]),
        },
      ],
    };
    const fn = kind === "excel" ? downloadReportExcel : downloadReportPdf;
    fn(payload).catch((e: Error) => toast.error(e.message));
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Office Staff"
          value={String(office?.totalStaff ?? 0)}
          tone="primary"
          hint="Office + HR + Office Mgr"
        />
        <StatCard
          label="Working Now (Today)"
          value={String(office?.workingToday ?? 0)}
          tone="success"
          hint="Currently punched in"
        />
        <StatCard
          label="Attendance Entries"
          value={String(office?.presentInRangeDays ?? 0)}
          hint={`${fmtDate(from)} → ${fmtDate(to)}`}
        />
        <StatCard
          label="Office Tasks Done"
          value={`${office?.tasksDone ?? 0} / ${office?.tasksAssigned ?? 0}`}
          tone="warning"
          hint="Assigned in period"
        />
      </div>

      <Section
        title={
          view === "daily"
            ? `Office Daily Attendance & Work Logs (${filteredLogs.length})`
            : `Office Staff Scorecard (${filteredEmployees.length})`
        }
        action={
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              onClick={() => exportOffice("excel")}
              disabled={!employees.length}
            >
              <FileSpreadsheet className="mr-1 size-3.5" /> Excel
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => exportOffice("pdf")}
              disabled={!employees.length}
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
              variant={view === "daily" ? "default" : "ghost"}
              className="h-7 px-3 text-xs"
              onClick={() => setView("daily")}
            >
              Daily Logs ({filteredLogs.length})
            </Button>
            <Button
              size="sm"
              variant={view === "scorecard" ? "default" : "ghost"}
              className="h-7 px-3 text-xs"
              onClick={() => setView("scorecard")}
            >
              Staff Summary ({filteredEmployees.length})
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[210px]">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
              <Input
                className="h-8 pl-8 text-xs"
                placeholder="Search office staff or work note…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            {empFilter !== "all" ? (
              <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setEmpFilter("all")}>
                Clear Filter
              </Button>
            ) : null}
          </div>
        </div>

        {isLoading ? (
          <p className="py-6 text-sm text-muted-foreground">Loading office staff logs…</p>
        ) : error ? (
          <p className="py-4 text-sm text-destructive">{error.message}</p>
        ) : view === "daily" ? (
          filteredLogs.length === 0 ? (
            <p className="py-6 text-sm text-muted-foreground">
              Selected period me office attendance logs nahi mile.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                    <th className="px-2 py-2 font-medium">Date</th>
                    <th className="px-2 py-2 font-medium">Employee</th>
                    <th className="px-2 py-2 font-medium">In → Out</th>
                    <th className="px-2 py-2 text-right font-medium">Hours</th>
                    <th className="px-2 py-2 text-right font-medium">Tasks / Output</th>
                    <th className="px-2 py-2 text-right font-medium">Rating</th>
                    <th className="px-2 py-2 font-medium">Daily Work Summary / Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {filteredLogs.map((l) => (
                    <tr key={`${l.userId}-${l.workDate}`}>
                      <td className="whitespace-nowrap px-2 py-2 text-xs">{fmtDate(l.workDate)}</td>
                      <td className="px-2 py-2">
                        <p className="font-medium">{l.name}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {l.designation} · {roleLabel[l.role as AppRole] ?? l.role}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-xs">
                        {fmtTime(l.punchIn)} → {fmtTime(l.punchOut)}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-right text-xs">
                        <Badge
                          variant={
                            l.status === "working"
                              ? "default"
                              : l.status === "completed"
                                ? "secondary"
                                : "outline"
                          }
                          className="text-[10px]"
                        >
                          {l.hoursLabel}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-right text-xs">
                        {l.tasksTotal > 0 ? `${l.tasksDone}/${l.tasksTotal} tasks` : "0 tasks"}
                        {l.otherWorkCount > 0 ? ` · ${l.otherWorkCount} logs` : ""}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-right text-xs">
                        {l.ratingStars != null ? (
                          <span className="inline-flex items-center gap-0.5 font-medium">
                            <Star className="size-3 fill-warning text-warning" /> {l.ratingStars}/5
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="max-w-[260px] px-2 py-2 text-xs text-muted-foreground">
                        {l.checkoutNote || l.ratingNote || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                  <th className="px-2 py-2 font-medium">Employee</th>
                  <th className="px-2 py-2 text-right font-medium">Present Days</th>
                  <th className="px-2 py-2 text-right font-medium">Total Hours</th>
                  <th className="px-2 py-2 text-right font-medium">Tasks</th>
                  <th className="px-2 py-2 text-right font-medium">Module Work</th>
                  <th className="px-2 py-2 text-right font-medium">Avg Rating</th>
                  <th className="px-2 py-2 font-medium">Latest Work Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {filteredEmployees.map((e) => {
                  const modTotal =
                    e.influencerCount +
                    e.baAppointmentCount +
                    e.socialCount +
                    e.complianceCount +
                    e.barcodeCount;
                  return (
                    <tr
                      key={e.userId}
                      className="cursor-pointer hover:bg-muted/40"
                      onClick={() => {
                        setEmpFilter(e.userId);
                        setView("daily");
                      }}
                    >
                      <td className="px-2 py-2">
                        <p className="font-medium">{e.name}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {e.designation} · {roleLabel[e.role as AppRole] ?? e.role}
                        </p>
                      </td>
                      <td className="px-2 py-2 text-right font-semibold">{e.presentDays}d</td>
                      <td className="px-2 py-2 text-right text-xs">
                        {fmtTotalHours(e.totalMinutes)}
                      </td>
                      <td className="px-2 py-2 text-right text-xs">
                        {e.tasksDone}/{e.tasksAssigned}
                      </td>
                      <td className="px-2 py-2 text-right text-xs">
                        {modTotal > 0 ? `${modTotal} entries` : "—"}
                      </td>
                      <td className="px-2 py-2 text-right text-xs">
                        {e.avgStars != null ? `${e.avgStars}/5` : "—"}
                      </td>
                      <td className="max-w-[260px] truncate px-2 py-2 text-xs text-muted-foreground">
                        {e.lastCheckoutNote || "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}
