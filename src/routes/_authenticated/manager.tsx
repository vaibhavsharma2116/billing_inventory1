import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Fragment, useState, useMemo, lazy, Suspense, type ReactNode } from "react";
import { ClientOnly } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useMe, roleLabel, type AppRole } from "@/hooks/useAuth";
import { getManagerScopeMeta } from "@/lib/manager-scope.functions";
import { Shell, StatCard, Section } from "@/components/sfa/Shell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { inr } from "@/lib/sfa";
import { MapPin, ExternalLink } from "lucide-react";
import type { SalesmanPosition } from "@/components/sfa/live-map-types";

const LiveMap = lazy(() => import("@/components/sfa/LiveMap"));

const monthStart = () => new Date().toISOString().slice(0, 8) + "01";
const todayStr = () => new Date().toISOString().slice(0, 10);

async function fetchAllRows<T>(
  buildPage: (fromIdx: number, toIdx: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<{ data: T[]; error: unknown }> {
  const PAGE = 1000;
  const all: T[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const res = await buildPage(offset, offset + PAGE - 1);
    if (res.error) return { data: all, error: res.error };
    const rows = res.data ?? [];
    all.push(...rows);
    if (rows.length < PAGE) break;
  }
  return { data: all, error: null };
}
import { downloadReportPdf, rs } from "@/lib/report-pdf";
import { MarginBudget } from "@/components/sfa/MarginBudget";
import { TargetAssign } from "@/components/sfa/TargetAssign";
import { BaSalesReport } from "@/components/sfa/BaSalesReport";
import { SkuStockIntelligence } from "@/components/sfa/SkuStockIntelligence";
import { MarketVisitsReport } from "@/components/sfa/MarketVisitsReport";
import {
  AllIndiaOverviewPanel,
  OfficeStaffPanel,
  useBusinessManagerOverviewData,
} from "@/components/sfa/BusinessManagerHub";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const Route = createFileRoute("/_authenticated/manager")({
  head: () => ({
    meta: [
      { title: "Manager Reports — POPPiK SFA" },
      {
        name: "description",
        content: "Sales manager view of assigned distributors, CSAs, retailers and field team performance.",
      },
      { property: "og:title", content: "Manager Reports — POPPiK SFA" },
      {
        property: "og:description",
        content: "Assigned distributor, CSA, retailer and team-wise sales, collections and attendance reports.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ManagerDashboard,
});

function ManagerDashboard() {
  const { data: me } = useMe();
  const fetchScopeMeta = useServerFn(getManagerScopeMeta);
  const [card, setCard] = useState<string | null>(null);
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayStr());
  const [teamDate, setTeamDate] = useState(todayStr());
  const [teamView, setTeamView] = useState<"attendance" | "performance">("attendance");
  const [teamSearch, setTeamSearch] = useState("");
  const [teamRoleFilter, setTeamRoleFilter] = useState("all");
  const [teamSupervisorFilter, setTeamSupervisorFilter] = useState("all");
  const [teamMapMode, setTeamMapMode] = useState<"list" | "map">("list");

  const isBmOrAdmin = me?.role === "business_manager" || me?.role === "super_admin";
  const isVisitsAllowed = [
    "bde",
    "ase",
    "asm",
    "manager",
    "business_manager",
    "super_admin",
  ].includes(me?.role ?? "");
  const bmOverview = useBusinessManagerOverviewData(from, to, isBmOrAdmin);

  const attFrom = teamDate < from ? teamDate : from;
  const attTo = teamDate > to ? teamDate : to;

  const { data, isLoading } = useQuery({
    queryKey: ["manager-scope", me?.profile?.id ?? null, me?.role ?? null, from, to, teamDate],
    enabled: !!me?.profile?.id,
    queryFn: async () => {
      const managerId = me!.profile!.id;
      const [dist, csa, ret, ord, coll, vis, distVis, att, attToday, ba, prof, asg, dep, lvs, hols, uRoles, scopeMeta] = await Promise.all([
        supabase.from("distributors").select("id, name, city, state, outstanding, csa_id"),
        supabase.from("csas").select("id, name, city, state, depot_id"),
        fetchAllRows((fromIdx, toIdx) =>
          supabase.from("retailers").select("id, name, city, retailer_type, distributor_id, outstanding, credit_limit").range(fromIdx, toIdx),
        ),
        fetchAllRows((fromIdx, toIdx) =>
          supabase
            .from("orders")
            .select("id, order_no, kind, status, total_amount, created_at, distributor_id, csa_id, retailer_id, salesman_id, depot_id")
            .gte("created_at", `${from}T00:00:00`)
            .lte("created_at", `${to}T23:59:59`)
            .order("created_at", { ascending: false })
            .range(fromIdx, toIdx),
        ),
        fetchAllRows((fromIdx, toIdx) =>
          supabase
            .from("collections")
            .select("id, amount, mode, created_at, retailer_id, salesman_id")
            .gte("created_at", `${from}T00:00:00`)
            .lte("created_at", `${to}T23:59:59`)
            .range(fromIdx, toIdx),
        ),
        fetchAllRows((fromIdx, toIdx) =>
          supabase
            .from("visits")
            .select("id, salesman_id, retailer_id, productive, checked_in_at")
            .gte("checked_in_at", `${from}T00:00:00`)
            .lte("checked_in_at", `${to}T23:59:59`)
            .range(fromIdx, toIdx),
        ),
        fetchAllRows((fromIdx, toIdx) =>
          supabase
            .from("distributor_visits")
            .select("id, salesman_id, distributor_name, visited_at")
            .gte("visited_at", `${from}T00:00:00`)
            .lte("visited_at", `${to}T23:59:59`)
            .range(fromIdx, toIdx),
        ),
        fetchAllRows((fromIdx, toIdx) =>
          supabase
            .from("attendance")
            .select("id, user_id, work_date, punch_in, punch_out, lat, lng, location_label")
            .gte("work_date", attFrom)
            .lte("work_date", attTo)
            .order("work_date", { ascending: false })
            .range(fromIdx, toIdx),
        ),
        supabase
          .from("attendance")
          .select("id, user_id, work_date, punch_in, punch_out, lat, lng, location_label")
          .eq("work_date", teamDate),
        fetchAllRows((fromIdx, toIdx) =>
          supabase
            .from("ba_sales")
            .select("id, ba_id, amount, qty, sale_date, products(name)")
            .gte("sale_date", from)
            .lte("sale_date", to)
            .order("sale_date", { ascending: false })
            .range(fromIdx, toIdx),
        ),
        supabase.from("profiles").select("id, full_name, phone, designation, distributor_id, csa_id, depot_id, reports_to"),
        supabase.from("manager_assignments").select("manager_id, distributor_id, csa_id, member_id"),
        supabase.from("depots").select("id, name, city, state"),
        supabase.from("leaves").select("user_id, from_date, to_date, status, leave_type").eq("status", "approved").lte("from_date", to).gte("to_date", from),
        supabase.from("company_holidays").select("id, date, name").gte("date", from).lte("date", to),
        supabase.from("user_roles").select("user_id, role"),
        fetchScopeMeta().catch(() => null),
      ]);


      const allAssignments = scopeMeta?.assignments ?? asg.data ?? [];
      const allProfiles = prof.data ?? [];
      const rolesList = (scopeMeta?.userRoles ?? uRoles.data ?? []) as { user_id: string; role: string }[];

      const rolePriority = (r: string) => {
        if (r === "super_admin") return 100;
        if (r === "manager" || r === "business_manager") return 90;
        if (r === "asm") return 80;
        if (r === "ase") return 70;
        if (r === "bde") return 60;
        if (r === "ba") return 50;
        if (r === "office") return 40;
        if (r === "salesman") return 30;
        return 10;
      };
      const roleMap = new Map<string, string>();
      [...rolesList]
        .sort((a, b) => rolePriority(a.role) - rolePriority(b.role))
        .forEach((r) => roleMap.set(r.user_id, r.role));

      const partyRoles = new Set(["distributor", "csa", "depot"]);
      const userRolesMap = new Map<string, string[]>();
      rolesList.forEach((r) => {
        const list = userRolesMap.get(r.user_id) || [];
        list.push(r.role);
        userRolesMap.set(r.user_id, list);
      });

      const isPartyUser = (userId: string, designation?: string | null) => {
        const rList = userRolesMap.get(userId) || [];
        if (rList.some((r) => partyRoles.has(r))) return true;
        if (designation && partyRoles.has(designation.toLowerCase())) return true;
        return false;
      };

      // Only actual employees (non-parties) can be in employee hierarchy
      const employeeProfiles = allProfiles.filter((p) => !isPartyUser(p.id, p.designation));
      const employeeMap = new Map(employeeProfiles.map((p) => [p.id, p]));

      // downline = this manager + everyone reporting (directly or indirectly) to them who is an employee
      const downline = new Set<string>([managerId]);
      let grew = true;
      while (grew) {
        grew = false;
        employeeProfiles.forEach((p) => {
          if (p.reports_to && downline.has(p.reports_to) && !downline.has(p.id)) {
            downline.add(p.id);
            grew = true;
          }
        });
      }

      const teamEmployeeIds = new Set<string>();
      downline.forEach((id) => {
        if (id !== managerId && employeeMap.has(id)) {
          teamEmployeeIds.add(id);
        }
      });

      const myRoles = userRolesMap.get(managerId) || [];
      const isAdmin = myRoles.some((r) => r === "admin" || r === "super_admin");
      const isAllIndia = isAdmin || me?.role === "business_manager" || myRoles.includes("business_manager");
      const officeOnlyRoles = new Set(["office", "office_manager", "hr"]);
      if (isAllIndia) {
        employeeProfiles.forEach((p) => {
          const rs = userRolesMap.get(p.id) || [];
          const isOfficeOnly = rs.length > 0 && rs.every((r) => officeOnlyRoles.has(r));
          if (p.id !== managerId && !isOfficeOnly) teamEmployeeIds.add(p.id);
        });
      }

      // assignments for distributors / CSAs mapped to this manager or their downline
      const assignments = allAssignments.filter((a) => a.manager_id && downline.has(a.manager_id));

      const distIds = new Set(assignments.map((a) => a.distributor_id).filter(Boolean) as string[]);
      const csaIds = new Set(assignments.map((a) => a.csa_id).filter(Boolean) as string[]);

      if (isAllIndia) {
        (dist.data ?? []).forEach((d) => distIds.add(d.id));
        (csa.data ?? []).forEach((c) => csaIds.add(c.id));
      } else {
        allProfiles.forEach((p) => {
          const inScope = downline.has(p.id) || (!!p.reports_to && downline.has(p.reports_to));
          if (inScope) {
            if (p.distributor_id) distIds.add(p.distributor_id);
            if (p.csa_id) csaIds.add(p.csa_id);
          }
        });
      }

      const distributors = (dist.data ?? []).filter((d) => distIds.has(d.id));
      const csas = (csa.data ?? []).filter((c) => csaIds.has(c.id));
      const retailers = isAllIndia
        ? (ret.data ?? [])
        : (ret.data ?? []).filter((r) => !!r.distributor_id && distIds.has(r.distributor_id));
      const retailerIds = new Set(retailers.map((r) => r.id));

      // profiles = ONLY the employee team reporting under this manager!
      const profiles = employeeProfiles.filter((p) => teamEmployeeIds.has(p.id));

      // master depots reachable through assigned CSAs or team members
      const depotIds = new Set<string>();
      csas.forEach((c) => {
        if (c.depot_id) depotIds.add(c.depot_id);
      });
      allProfiles.forEach((p) => {
        const inScope =
          downline.has(p.id) ||
          teamEmployeeIds.has(p.id) ||
          (!!p.reports_to && downline.has(p.reports_to));
        if (p.depot_id && inScope) depotIds.add(p.depot_id);
      });
      const depots = (dep.data ?? []).filter((d) => depotIds.has(d.id));

      const orders = (ord.data ?? []).filter(
        (o) =>
          (o.distributor_id && distIds.has(o.distributor_id)) ||
          (o.csa_id && csaIds.has(o.csa_id)) ||
          (o.retailer_id && retailerIds.has(o.retailer_id)) ||
          (o.salesman_id && (teamEmployeeIds.has(o.salesman_id) || o.salesman_id === managerId)) ||
          (o.depot_id && depotIds.has(o.depot_id)),
      );

      const combinedAttendance = [...(attToday.data ?? [])];
      const seenAtt = new Set(combinedAttendance.map((a) => `${a.user_id}|${a.work_date}`));
      (att.data ?? []).forEach((a) => {
        if (!seenAtt.has(`${a.user_id}|${a.work_date}`)) {
          combinedAttendance.push(a);
          seenAtt.add(`${a.user_id}|${a.work_date}`);
        }
      });

      return {
        distributors,
        csas,
        depots,
        retailers,
        orders,
        collections: (coll.data ?? []).filter(
          (c) =>
            (c.salesman_id && (teamEmployeeIds.has(c.salesman_id) || c.salesman_id === managerId)) ||
            (c.retailer_id && retailerIds.has(c.retailer_id)),
        ),
        visits: (vis.data ?? []).filter(
          (v) =>
            (v.salesman_id && (teamEmployeeIds.has(v.salesman_id) || v.salesman_id === managerId)) ||
            (v.retailer_id && retailerIds.has(v.retailer_id)),
        ),
        distributorVisits: (distVis.data ?? []).filter(
          (dv) => dv.salesman_id && (teamEmployeeIds.has(dv.salesman_id) || dv.salesman_id === managerId),
        ),
        attendance: combinedAttendance.filter((a) => teamEmployeeIds.has(a.user_id) || a.user_id === managerId),
        baSales: (ba.data ?? []).filter((b) => b.ba_id && (teamEmployeeIds.has(b.ba_id) || b.ba_id === managerId)),
        leaves: (lvs.data ?? []).filter((l) => l.user_id && (teamEmployeeIds.has(l.user_id) || l.user_id === managerId)),
        holidays: hols.data ?? [],
        profiles,
        allProfiles,
        userRoles: rolesList,
        roleMap,
      };
    },
  });


  const orders = data?.orders ?? [];
  const secondary = orders.filter((o) => o.kind === "secondary");
  const primary = orders.filter((o) => o.kind === "primary");
  const sum = (rows: { total_amount: number | null }[]) => rows.reduce((a, r) => a + Number(r.total_amount ?? 0), 0);
  const secondaryValue = sum(secondary);
  const primaryValue = sum(primary);
  const collected = (data?.collections ?? []).reduce((a, c) => a + Number(c.amount ?? 0), 0);
  const distOutstanding = (data?.distributors ?? []).reduce((a, d) => a + Number(d.outstanding ?? 0), 0);
  const retailerOutstanding = (data?.retailers ?? []).reduce((a, r) => a + Number(r.outstanding ?? 0), 0);
  const outstanding = distOutstanding + retailerOutstanding;
  const visits = data?.visits ?? [];
  const distVisits = data?.distributorVisits ?? [];
  const totalVisitsCount = visits.length + distVisits.length;
  const productive = visits.filter((v) => v.productive).length;

  const nameOfUser = (id: string | null) =>
    (data?.allProfiles ?? data?.profiles ?? []).find((p) => p.id === id)?.full_name || "—";
  const nameOfDist = (id: string | null) => (data?.distributors ?? []).find((d) => d.id === id)?.name || "—";
  const nameOfCsa = (id: string | null) => (data?.csas ?? []).find((c) => c.id === id)?.name || "—";
  const nameOfRetailer = (id: string | null) => (data?.retailers ?? []).find((r) => r.id === id)?.name || "—";

  // distributor-wise secondary + primary
  const distRows = (data?.distributors ?? []).map((d) => {
    const sec = secondary.filter((o) => o.distributor_id === d.id);
    const pri = primary.filter((o) => o.distributor_id === d.id);
    return {
      id: d.id,
      name: d.name,
      city: [d.city, d.state].filter(Boolean).join(", "),
      secondary: sum(sec),
      primary: sum(pri),
      outstanding: Number(d.outstanding ?? 0),
      retailers: (data?.retailers ?? []).filter((r) => r.distributor_id === d.id).length,
    };
  });

  const csaRows = (data?.csas ?? []).map((c) => {
    const pri = primary.filter((o) => o.csa_id === c.id);
    return {
      id: c.id,
      name: c.name,
      city: [c.city, c.state].filter(Boolean).join(", "),
      value: sum(pri),
      count: pri.length,
    };
  });

  const depotRows = (data?.depots ?? []).map((d) => {
    const csaIdsOfDepot = (data?.csas ?? []).filter((c) => c.depot_id === d.id).map((c) => c.id);
    const dep = orders.filter((o) => o.depot_id === d.id);
    return {
      id: d.id,
      name: d.name,
      city: [d.city, d.state].filter(Boolean).join(", "),
      csas: csaIdsOfDepot.length,
      value: sum(dep),
      count: dep.length,
    };
  });



  const retailerRows = (data?.retailers ?? []).map((r) => {
    const os = secondary.filter((o) => o.retailer_id === r.id);
    return {
      id: r.id,
      name: r.name,
      city: r.city ?? "",
      type: r.retailer_type,
      distributor: nameOfDist(r.distributor_id),
      sales: sum(os),
      outstanding: Number(r.outstanding ?? 0),
    };
  });

  const teamRows = (data?.profiles ?? []).map((p) => {
    const os = secondary.filter((o) => o.salesman_id === p.id);
    const baAmt = (data?.baSales ?? [])
      .filter((b) => b.ba_id === p.id)
      .reduce((a, b) => a + Number(b.amount ?? 0), 0);
    const v = visits.filter((x) => x.salesman_id === p.id);
    const dv = distVisits.filter((x) => x.salesman_id === p.id);
    const present = new Set(
      (data?.attendance ?? [])
        .filter((a) => a.user_id === p.id && a.punch_in && a.work_date >= from && a.work_date <= to)
        .map((a) => a.work_date),
    ).size;

    // Calculate leave days intersecting with [from, to]
    let leaveDays = 0;
    (data?.leaves ?? []).filter((l) => l.user_id === p.id).forEach((l) => {
      const s = l.from_date! < from ? from : l.from_date!;
      const e = l.to_date! > to ? to : l.to_date!;
      if (s <= e) {
        const span = Math.floor((new Date(e).getTime() - new Date(s).getTime()) / (1000 * 60 * 60 * 24)) + 1;
        const isHalf = String((l as { leave_type?: string | null }).leave_type ?? "").toLowerCase().includes("half");
        leaveDays += isHalf && span === 1 ? 0.5 : span;
      }
    });

    const hols = (data?.holidays ?? []).length;

    const coll = (data?.collections ?? [])
      .filter((c) => c.salesman_id === p.id)
      .reduce((a, c) => a + Number(c.amount ?? 0), 0);

    const rawRole = data?.roleMap?.get(p.id) || p.designation || "salesman";
    const roleDisplay = p.designation?.trim() || (roleLabel[rawRole as AppRole] ?? rawRole.toUpperCase());

    return {
      id: p.id,
      name: p.full_name || "—",
      designation: roleDisplay,
      sales: sum(os) + baAmt,
      visits: v.length + dv.length,
      retailerVisits: v.length,
      distVisits: dv.length,
      productive: v.filter((x) => x.productive).length,
      collections: coll,
      presentDays: present,
      leaveDays,
      holidays: hols,
    };
  });

  const reportingRows = (data?.profiles ?? [])
    .filter((p) => (p as { reports_to?: string | null }).reports_to && p.id !== me?.profile?.id)
    .map((p) => {
      const mgr = (p as { reports_to?: string | null }).reports_to ?? null;
      const rawRole = data?.roleMap?.get(p.id) || p.designation || "salesman";
      return {
        id: p.id,
        name: p.full_name || "—",
        designation: p.designation?.trim() || (roleLabel[rawRole as AppRole] ?? rawRole.toUpperCase()),
        managerName: mgr === me?.profile?.id ? "you" : nameOfUser(mgr),
      };
    });

  const teamAttendanceRows = useMemo(() => {
    if (!data) return [];
    const attOnDate = data.attendance.filter((a) => a.work_date === teamDate);
    const attMap = new Map(attOnDate.map((a) => [a.user_id, a]));
    const allProfs = data.allProfiles ?? [];
    const rMap = data.roleMap ?? new Map();

    return (data.profiles ?? []).map((p) => {
      const rawRole = rMap.get(p.id) || p.designation || "salesman";
      const sup = allProfs.find((x) => x.id === p.reports_to);
      const att = attMap.get(p.id);

      const punchIn = att?.punch_in ?? null;
      const punchOut = att?.punch_out ?? null;
      const lat = att?.lat ? Number(att.lat) : null;
      const lng = att?.lng ? Number(att.lng) : null;
      const locationLabel = att?.location_label || (lat && lng ? `${lat.toFixed(4)}, ${lng.toFixed(4)}` : null);

      let status: "punched_in" | "punched_out" | "not_punched" = "not_punched";
      if (punchIn && !punchOut) status = "punched_in";
      else if (punchIn && punchOut) status = "punched_out";

      const rLabel = roleLabel[rawRole as AppRole] ?? (p.designation || rawRole.toUpperCase());

      return {
        id: p.id,
        name: p.full_name || "Employee",
        phone: p.phone,
        role: rawRole,
        roleTitle: rLabel,
        supervisorId: p.reports_to ?? null,
        supervisorName: sup?.full_name ?? "—",
        status,
        punchIn,
        punchOut,
        lat,
        lng,
        locationLabel,
      };
    });
  }, [data, teamDate]);

  const filteredTeamAttendance = useMemo(() => {
    let rows = teamAttendanceRows;
    const q = teamSearch.trim().toLowerCase();
    if (q) {
      rows = rows.filter(
        (r) =>
          r.name.toLowerCase().includes(q) ||
          (r.phone && r.phone.toLowerCase().includes(q)) ||
          (r.locationLabel && r.locationLabel.toLowerCase().includes(q)) ||
          r.roleTitle.toLowerCase().includes(q) ||
          r.supervisorName.toLowerCase().includes(q),
      );
    }
    if (teamRoleFilter !== "all") {
      rows = rows.filter((r) => r.role === teamRoleFilter);
    }
    if (teamSupervisorFilter !== "all") {
      rows = rows.filter((r) => r.supervisorId === teamSupervisorFilter);
    }
    return rows;
  }, [teamAttendanceRows, teamSearch, teamRoleFilter, teamSupervisorFilter]);

  const teamPositions: SalesmanPosition[] = useMemo(() => {
    return filteredTeamAttendance
      .filter((r) => r.lat && r.lng)
      .map((r) => ({
        userId: r.id,
        name: `${r.name} (${r.roleTitle})`,
        lat: r.lat!,
        lng: r.lng!,
        recordedAt: r.punchOut || r.punchIn || new Date().toISOString(),
        accuracy: null,
        punchedIn: r.status === "punched_in",
      }));
  }, [filteredTeamAttendance]);

  const supervisorOptions = useMemo(() => {
    const supMap = new Map<string, string>();
    teamAttendanceRows.forEach((r) => {
      if (r.supervisorId && r.supervisorName !== "—") {
        supMap.set(r.supervisorId, r.supervisorName);
      }
    });
    return Array.from(supMap.entries()).map(([id, name]) => ({ id, name }));
  }, [teamAttendanceRows]);

  const distinctRoles = useMemo(() => {
    const rMap = new Map<string, string>();
    teamAttendanceRows.forEach((r) => {
      rMap.set(r.role, r.roleTitle);
    });
    return Array.from(rMap.entries()).map(([role, title]) => ({ role, title }));
  }, [teamAttendanceRows]);

  const onDutyCount = teamAttendanceRows.filter((r) => r.status === "punched_in").length;
  const closedCount = teamAttendanceRows.filter((r) => r.status === "punched_out").length;
  const notPunchedCount = teamAttendanceRows.filter((r) => r.status === "not_punched").length;

  const exportPdf = () =>
    downloadReportPdf({
      fileName: "manager-report.pdf",
      title: "Manager Performance Report",
      subtitle: me?.profile?.full_name ?? "Sales Manager",
      meta: [
        `Secondary sales: ${rs(secondaryValue)}`,
        `Primary purchases: ${rs(primaryValue)}`,
        `Collections: ${rs(collected)}`,
        `Distributor outstanding: ${rs(distOutstanding)}`,
        `Retailer outstanding: ${rs(retailerOutstanding)}`,
      ],
      tables: [
        {
          title: "Distributor-wise",
          head: ["Distributor", "Retailers", "Secondary", "Primary", "Outstanding"],
          rows: distRows.map((d) => [d.name, d.retailers, rs(d.secondary), rs(d.primary), rs(d.outstanding)]),
        },
        {
          title: "CSA-wise",
          head: ["CSA", "Orders", "Value"],
          rows: csaRows.map((c) => [c.name, c.count, rs(c.value)]),
        },
        {
          title: "Retailer-wise",
          head: ["Retailer", "Type", "Distributor", "Sales", "Outstanding"],
          rows: retailerRows.map((r) => [r.name, r.type, r.distributor, rs(r.sales), rs(r.outstanding)]),
        },
        {
          title: "Team-wise",
          head: ["Member", "Sales", "Visits", "Productive", "Collections", "Present days"],
          rows: teamRows.map((t) => [t.name, rs(t.sales), t.visits, t.productive, rs(t.collections), t.presentDays]),
        },
      ],
    });

  const dt = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-IN") : "—");

  const partyOf = (o: (typeof orders)[number]) =>
    o.retailer_id ? nameOfRetailer(o.retailer_id) : o.distributor_id ? nameOfDist(o.distributor_id) : nameOfCsa(o.csa_id);

  const cardDetails: Record<string, { title: string; head: string[]; rows: string[][] }> = {
    secondary: {
      title: "Secondary sales — order wise",
      head: ["Order", "Party", "Booked by", "Status", "Value", "Date"],
      rows: secondary.map((o) => [
        o.order_no,
        partyOf(o),
        nameOfUser(o.salesman_id),
        o.status,
        inr(Number(o.total_amount ?? 0)),
        dt(o.created_at),
      ]),
    },
    primary: {
      title: "Primary purchases — order wise",
      head: ["Order", "Distributor", "CSA", "Status", "Value", "Date"],
      rows: primary.map((o) => [
        o.order_no,
        nameOfDist(o.distributor_id),
        nameOfCsa(o.csa_id),
        o.status,
        inr(Number(o.total_amount ?? 0)),
        dt(o.created_at),
      ]),
    },
    collections: {
      title: "Collections — entry wise",
      head: ["Retailer", "Collected by", "Mode", "Amount", "Date"],
      rows: (data?.collections ?? []).map((c) => [
        nameOfRetailer(c.retailer_id),
        nameOfUser(c.salesman_id),
        c.mode ?? "—",
        inr(Number(c.amount ?? 0)),
        dt(c.created_at),
      ]),
    },
    distOutstanding: {
      title: "Distributor outstanding — party wise",
      head: ["Distributor", "City", "State", "Outstanding"],
      rows: (data?.distributors ?? [])
        .filter((d) => Number(d.outstanding ?? 0) > 0)
        .sort((a, b) => Number(b.outstanding ?? 0) - Number(a.outstanding ?? 0))
        .map((d) => [d.name, d.city ?? "—", d.state ?? "—", inr(Number(d.outstanding ?? 0))]),
    },
    retailerOutstanding: {
      title: "Retailer outstanding — party wise",
      head: ["Retailer", "Type", "Distributor", "City", "Outstanding"],
      rows: (data?.retailers ?? [])
        .filter((r) => Number(r.outstanding ?? 0) > 0)
        .sort((a, b) => Number(b.outstanding ?? 0) - Number(a.outstanding ?? 0))
        .map((r) => [
          r.name,
          r.retailer_type ?? "Retailer",
          nameOfDist(r.distributor_id),
          r.city ?? "—",
          inr(Number(r.outstanding ?? 0)),
        ]),
    },
  };

  const detail = card ? cardDetails[card] : null;

  const exportDetail = () => {
    if (!detail) return;
    downloadReportPdf({
      fileName: `manager-${card}.pdf`,
      title: detail.title,
      subtitle: me?.profile?.full_name ?? "Sales Manager",
      meta: [`${detail.rows.length} records`],
      tables: [{ title: detail.title, head: detail.head, rows: detail.rows }],
    });
  };

  return (
    <Shell
      title="Manager Reports"
      subtitle={`${me?.profile?.full_name ?? "Manager"} · ${me?.role ? roleLabel[me.role] : ""}`}
      {...(me?.role === "super_admin"
        ? {
            nav: [
              { to: "/admin", label: "Control Tower" },
              { to: "/manager", label: "Team / BM View" },
              { to: "/reports", label: "Reports" },
              { to: "/sku-reports", label: "SKU & Stock" },
              { to: "/live-map", label: "Live Map" },
              { to: "/hr", label: "HR & Payroll" },
            ],
          }
        : {})}
    >
      <div className="mb-4 flex flex-wrap items-end gap-3 rounded-2xl border border-border/60 bg-card p-4">
        <div className="space-y-1.5">
          <Label>From</Label>
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>To</Label>
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <p className="pb-2 text-xs text-muted-foreground flex-1">
          Date filter applies to orders, visits, attendance, collections, and BA sales. Outstanding balances are live.
        </p>
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading your team reports…</p>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 lg:grid-cols-5">
            {[
              { key: "secondary", label: "Secondary Sales", value: secondaryValue, hint: `${secondary.length} orders` },
              { key: "primary", label: "Primary Purchases", value: primaryValue, hint: `${primary.length} orders` },
              { key: "collections", label: "Collections", value: collected, hint: `${(data?.collections ?? []).length} entries` },
              {
                key: "distOutstanding",
                label: "Distributor Outstanding",
                value: distOutstanding,
                hint: `${(data?.distributors ?? []).filter((d) => Number(d.outstanding ?? 0) > 0).length} distributors`,
                tone: "danger" as const,
              },
              {
                key: "retailerOutstanding",
                label: "Retailer Outstanding",
                value: retailerOutstanding,
                hint: `${(data?.retailers ?? []).filter((r) => Number(r.outstanding ?? 0) > 0).length} retailers`,
                tone: "danger" as const,
              },
            ].map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => setCard(card === c.key ? null : c.key)}
                className={`text-left rounded-2xl transition ${card === c.key ? "ring-2 ring-primary" : "hover:opacity-90"}`}
              >
                <StatCard label={c.label} value={inr(c.value)} hint={`${c.hint} · tap for detail`} {...(c.tone ? { tone: c.tone } : {})} />
              </button>
            ))}
          </div>

          {detail ? (
            <Section title={detail.title}>
              <div className="mb-2 flex items-center gap-2">
                <Badge variant="secondary">{detail.rows.length} records</Badge>
                <Button size="sm" variant="outline" className="ml-auto" onClick={exportDetail}>
                  Download PDF
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setCard(null)}>
                  Close
                </Button>
              </div>
              <Table head={detail.head} rows={detail.rows} />
            </Section>
          ) : null}


          <TargetAssign team={(data?.profiles ?? []).filter((p) => p.id !== me?.profile?.id)} />

          <Section title={`My reporting team (${reportingRows.length})`}>
            <p className="mb-2 text-xs text-muted-foreground">
              Every distributor, CSA, retailer and BA under your reporting chain rolls up into these reports.
            </p>
            <div className="space-y-2">
              {reportingRows.map((m) => (
                <div key={m.id} className="flex items-center justify-between rounded-2xl border border-border/60 p-3 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{m.name}</p>
                    <p className="text-xs text-muted-foreground">{m.designation || "Team member"}</p>
                  </div>
                  <Badge variant="secondary">Reports to {m.managerName}</Badge>
                </div>
              ))}
              {reportingRows.length === 0 ? (
                <p className="text-sm text-muted-foreground">No one is mapped to report to you yet.</p>
              ) : null}
            </div>
          </Section>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{distRows.length} distributors</Badge>
            <Badge variant="secondary">{csaRows.length} CSAs</Badge>
            <Badge variant="secondary">{depotRows.length} master depots</Badge>
            <Badge variant="secondary">{retailerRows.length} retailers</Badge>
            <Badge variant="secondary">
              {totalVisitsCount} visits · {productive} productive
            </Badge>
            <Button size="sm" variant="outline" className="ml-auto" onClick={exportPdf}>
              Download PDF
            </Button>
          </div>

          <Tabs defaultValue="distributors" className="mt-6">
            <TabsList className="h-auto min-h-10 flex-wrap gap-1.5 p-1.5 overflow-visible">
              <TabsTrigger value="distributors">Distributors</TabsTrigger>
              <TabsTrigger value="csa">CSA</TabsTrigger>
              <TabsTrigger value="depots">Master Depot</TabsTrigger>
              <TabsTrigger value="retailers">Retailers</TabsTrigger>
              {isVisitsAllowed ? (
                <TabsTrigger value="market_visits">Market Visits</TabsTrigger>
              ) : null}
              {isVisitsAllowed ? (
                <TabsTrigger value="ba_sales">BA Sales</TabsTrigger>
              ) : null}
              {isVisitsAllowed ? (
                <TabsTrigger value="sku_stock">SKU &amp; Stock</TabsTrigger>
              ) : null}
              {isBmOrAdmin ? (
                <TabsTrigger value="all_india">All India</TabsTrigger>
              ) : null}
              {isBmOrAdmin ? (
                <TabsTrigger value="office_staff">Office Staff</TabsTrigger>
              ) : null}
              <TabsTrigger value="team">Team</TabsTrigger>
              <TabsTrigger value="orders">Orders</TabsTrigger>
              <TabsTrigger value="margin">Margin Budget</TabsTrigger>
            </TabsList>

            {isVisitsAllowed ? (
              <TabsContent value="market_visits">
                <MarketVisitsReport from={from} to={to} />
              </TabsContent>
            ) : null}

            {isVisitsAllowed ? (
              <TabsContent value="ba_sales">
                <BaSalesReport
                  from={from}
                  to={to}
                  onDateRangeChange={(nextFrom, nextTo) => {
                    setFrom(nextFrom);
                    setTo(nextTo);
                  }}
                />
              </TabsContent>
            ) : null}

            {isVisitsAllowed ? (
              <TabsContent value="sku_stock">
                <SkuStockIntelligence
                  from={from}
                  to={to}
                  onDateRangeChange={(nextFrom, nextTo) => {
                    setFrom(nextFrom);
                    setTo(nextTo);
                  }}
                />
              </TabsContent>
            ) : null}

            {isBmOrAdmin ? (
              <TabsContent value="all_india">
                <AllIndiaOverviewPanel
                  data={bmOverview.data}
                  isLoading={bmOverview.isLoading}
                  error={bmOverview.error as Error | null}
                  from={from}
                  to={to}
                />
              </TabsContent>
            ) : null}

            {isBmOrAdmin ? (
              <TabsContent value="office_staff">
                <OfficeStaffPanel
                  data={bmOverview.data}
                  isLoading={bmOverview.isLoading}
                  error={bmOverview.error as Error | null}
                  from={from}
                  to={to}
                />
              </TabsContent>
            ) : null}

            <TabsContent value="margin">
              <MarginBudget
                distributorIds={distRows.map((d) => d.id)}
                csaIds={csaRows.map((c) => c.id)}
                title="Margin budget — my zone"
              />
            </TabsContent>



            <TabsContent value="distributors">
              <Section title="Distributor-wise performance">
                <Table
                  head={["Distributor", "City", "Retailers", "Secondary", "Primary", "Outstanding"]}
                  rows={distRows.map((d) => [d.name, d.city, String(d.retailers), inr(d.secondary), inr(d.primary), inr(d.outstanding)])}
                  detail={(i) => {
                    const d = distRows[i]!;
                    const rows = orders
                      .filter((o) => o.distributor_id === d.id)
                      .map((o) => [o.order_no, o.kind, o.status, inr(Number(o.total_amount ?? 0)), dt(o.created_at)]);
                    return (
                      <MiniDetail
                        stats={[
                          ["Secondary", inr(d.secondary)],
                          ["Primary", inr(d.primary)],
                          ["Outstanding", inr(d.outstanding)],
                          ["Retailers", String(d.retailers)],
                        ]}
                        head={["Order", "Type", "Status", "Value", "Date"]}
                        rows={rows}
                      />
                    );
                  }}
                />
              </Section>
            </TabsContent>

            <TabsContent value="csa">
              <Section title="CSA-wise primary billing">
                <Table
                  head={["CSA", "City", "Orders", "Value"]}
                  rows={csaRows.map((c) => [c.name, c.city, String(c.count), inr(c.value)])}
                  detail={(i) => {
                    const c = csaRows[i]!;
                    const rows = primary
                      .filter((o) => o.csa_id === c.id)
                      .map((o) => [o.order_no, nameOfDist(o.distributor_id), o.status, inr(Number(o.total_amount ?? 0)), dt(o.created_at)]);
                    return (
                      <MiniDetail
                        stats={[
                          ["Orders", String(c.count)],
                          ["Value", inr(c.value)],
                        ]}
                        head={["Order", "Distributor", "Status", "Value", "Date"]}
                        rows={rows}
                      />
                    );
                  }}
                />
              </Section>
            </TabsContent>

            <TabsContent value="depots">
              <Section title="Master depot — mapped to my zone">
                <Table
                  head={["Master Depot", "City", "CSAs", "Orders", "Value"]}
                  rows={depotRows.map((d) => [d.name, d.city, String(d.csas), String(d.count), inr(d.value)])}
                  detail={(i) => {
                    const d = depotRows[i]!;
                    const rows = (data?.csas ?? [])
                      .filter((c) => c.depot_id === d.id)
                      .map((c) => [c.name, [c.city, c.state].filter(Boolean).join(", ") || "—"]);
                    return (
                      <MiniDetail
                        stats={[
                          ["Orders", String(d.count)],
                          ["Value", inr(d.value)],
                          ["CSAs", String(d.csas)],
                        ]}
                        head={["CSA", "City"]}
                        rows={rows}
                      />
                    );
                  }}
                />
                {depotRows.length === 0 ? (
                  <p className="mt-2 text-sm text-muted-foreground">
                    No master depot is mapped to your team or CSAs yet.
                  </p>
                ) : null}
              </Section>
            </TabsContent>



            <TabsContent value="retailers">
              <Section title="Retailer / outlet-wise sales">
                <Table
                  head={["Retailer", "Type", "City", "Distributor", "Sales", "Outstanding"]}
                  rows={retailerRows.map((r) => [r.name, r.type, r.city, r.distributor, inr(r.sales), inr(r.outstanding)])}
                  detail={(i) => {
                    const r = retailerRows[i]!;
                    const rows = secondary
                      .filter((o) => o.retailer_id === r.id)
                      .map((o) => [o.order_no, nameOfUser(o.salesman_id), o.status, inr(Number(o.total_amount ?? 0)), dt(o.created_at)]);
                    const paid = (data?.collections ?? [])
                      .filter((c) => c.retailer_id === r.id)
                      .reduce((a, c) => a + Number(c.amount ?? 0), 0);
                    return (
                      <MiniDetail
                        stats={[
                          ["Sales", inr(r.sales)],
                          ["Collected", inr(paid)],
                          ["Outstanding", inr(r.outstanding)],
                        ]}
                        head={["Order", "Booked by", "Status", "Value", "Date"]}
                        rows={rows}
                      />
                    );
                  }}
                />
              </Section>
            </TabsContent>

            <TabsContent value="team">
              <div className="space-y-4">
                {/* Sub-view Switcher: Attendance vs Performance */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
                  <div className="flex flex-wrap gap-1">
                    <Button
                      size="sm"
                      variant={teamView === "attendance" ? "default" : "outline"}
                      onClick={() => setTeamView("attendance")}
                    >
                      📍 Live Attendance & Location ({onDutyCount} on duty)
                    </Button>
                    <Button
                      size="sm"
                      variant={teamView === "performance" ? "default" : "outline"}
                      onClick={() => setTeamView("performance")}
                    >
                      📊 Performance Summary
                    </Button>
                  </div>
                  {teamView === "attendance" && (
                    <div className="flex items-center gap-2">
                      <Label className="text-xs text-muted-foreground whitespace-nowrap">Date:</Label>
                      <Input
                        type="date"
                        className="h-8 w-36 text-xs bg-background"
                        value={teamDate}
                        max={todayStr()}
                        onChange={(e) => setTeamDate(e.target.value)}
                      />
                      {teamDate !== todayStr() && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 text-xs px-2"
                          onClick={() => setTeamDate(todayStr())}
                        >
                          Today
                        </Button>
                      )}
                    </div>
                  )}
                </div>

                {teamView === "attendance" ? (
                  <div className="space-y-4">
                    {/* Stat Badges */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <StatCard label="Total Team" value={String(teamAttendanceRows.length)} />
                      <StatCard label="Punched In (Active)" value={String(onDutyCount)} tone="success" hint="Working now" />
                      <StatCard label="Day Closed" value={String(closedCount)} tone="primary" hint="Punched out" />
                      <StatCard label="Not Punched" value={String(notPunchedCount)} tone="danger" hint="Absent / Off" />
                    </div>

                    {/* Filter and View Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/20 p-2.5">
                      <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[280px]">
                        <Input
                          placeholder="Search member, phone, location..."
                          className="h-8 text-xs bg-background max-w-[240px]"
                          value={teamSearch}
                          onChange={(e) => setTeamSearch(e.target.value)}
                        />
                        {distinctRoles.length > 1 && (
                          <select
                            className="h-8 rounded-md border border-input bg-background px-2.5 text-xs"
                            value={teamRoleFilter}
                            onChange={(e) => setTeamRoleFilter(e.target.value)}
                          >
                            <option value="all">All roles ({teamAttendanceRows.length})</option>
                            {distinctRoles.map((r) => (
                              <option key={r.role} value={r.role}>
                                {r.title}
                              </option>
                            ))}
                          </select>
                        )}
                        {supervisorOptions.length > 1 && (
                          <select
                            className="h-8 rounded-md border border-input bg-background px-2.5 text-xs max-w-[200px]"
                            value={teamSupervisorFilter}
                            onChange={(e) => setTeamSupervisorFilter(e.target.value)}
                          >
                            <option value="all">All supervisors</option>
                            {supervisorOptions.map((s) => (
                              <option key={s.id} value={s.id}>
                                Under {s.name}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <Button
                          size="sm"
                          variant={teamMapMode === "list" ? "default" : "outline"}
                          className="h-8 text-xs"
                          onClick={() => setTeamMapMode("list")}
                        >
                          📋 List
                        </Button>
                        <Button
                          size="sm"
                          variant={teamMapMode === "map" ? "default" : "outline"}
                          className="h-8 text-xs"
                          onClick={() => setTeamMapMode("map")}
                        >
                          🗺️ Map ({teamPositions.length})
                        </Button>
                      </div>
                    </div>

                    {/* Content: Map or List */}
                    {teamMapMode === "map" ? (
                      <Section title={`Team Map — ${new Date(`${teamDate}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`}>
                        <div className="p-2 space-y-2">
                          <ClientOnly fallback={<div className="h-[420px] w-full animate-pulse rounded-2xl bg-muted" />}>
                            <Suspense fallback={<div className="h-[420px] w-full animate-pulse rounded-2xl bg-muted" />}>
                              <LiveMap positions={teamPositions} />
                            </Suspense>
                          </ClientOnly>
                          <p className="text-[11px] text-muted-foreground text-center">
                            Showing {teamPositions.length} members with GPS coordinates. Green marker = Active, Gray = Punched out.
                          </p>
                        </div>
                      </Section>
                    ) : (
                      <Section title={`Team Attendance & Location — ${new Date(`${teamDate}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} (${filteredTeamAttendance.length})`}>
                        {filteredTeamAttendance.length === 0 ? (
                          <p className="p-4 text-center text-sm text-muted-foreground">No team members match your filter.</p>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                              <thead>
                                <tr className="border-b border-border/60 text-left text-xs uppercase tracking-wide text-muted-foreground">
                                  <th className="px-3 py-2.5 font-medium">Member</th>
                                  <th className="px-3 py-2.5 font-medium">Reports To</th>
                                  <th className="px-3 py-2.5 font-medium">Status</th>
                                  <th className="px-3 py-2.5 font-medium">Punch In</th>
                                  <th className="px-3 py-2.5 font-medium">Punch Out</th>
                                  <th className="px-3 py-2.5 font-medium">Location</th>
                                  <th className="px-3 py-2.5 font-medium text-right">Map</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-border/40">
                                {filteredTeamAttendance.map((m) => {
                                  const pinTime = m.punchIn
                                    ? new Date(m.punchIn).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true })
                                    : "—";
                                  const poutTime = m.punchOut
                                    ? new Date(m.punchOut).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true })
                                    : m.punchIn
                                      ? "Working..."
                                      : "—";

                                  return (
                                    <tr key={m.id} className="hover:bg-muted/30 transition-colors">
                                      <td className="px-3 py-2.5 whitespace-nowrap">
                                        <div className="flex flex-col">
                                          <div className="flex items-center gap-1.5">
                                            <span className="font-medium text-foreground">{m.name}</span>
                                            <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4">
                                              {m.roleTitle}
                                            </Badge>
                                          </div>
                                          {m.phone && <span className="text-[11px] text-muted-foreground">{m.phone}</span>}
                                        </div>
                                      </td>
                                      <td className="px-3 py-2.5 whitespace-nowrap text-xs text-muted-foreground">
                                        {m.supervisorName}
                                      </td>
                                      <td className="px-3 py-2.5 whitespace-nowrap">
                                        {m.status === "punched_in" && (
                                          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20">
                                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                                            On Duty
                                          </span>
                                        )}
                                        {m.status === "punched_out" && (
                                          <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 bg-blue-500/10 px-2 py-0.5 rounded-full border border-blue-500/20">
                                            <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
                                            Day Closed
                                          </span>
                                        )}
                                        {m.status === "not_punched" && (
                                          <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground bg-muted/40 px-2 py-0.5 rounded-full">
                                            <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground/50" />
                                            Not Punched
                                          </span>
                                        )}
                                      </td>
                                      <td className="px-3 py-2.5 whitespace-nowrap text-xs">
                                        {pinTime}
                                      </td>
                                      <td className="px-3 py-2.5 whitespace-nowrap text-xs">
                                        {poutTime}
                                      </td>
                                      <td className="px-3 py-2.5 text-xs max-w-[220px] truncate" title={m.locationLabel || "No location recorded"}>
                                        {m.locationLabel ? (
                                          <span className="inline-flex items-center gap-1 text-muted-foreground">
                                            <MapPin className="size-3 shrink-0 text-muted-foreground" />
                                            <span className="truncate">{m.locationLabel}</span>
                                          </span>
                                        ) : (
                                          <span className="text-muted-foreground/60">—</span>
                                        )}
                                      </td>
                                      <td className="px-3 py-2.5 whitespace-nowrap text-right">
                                        {m.lat && m.lng ? (
                                          <a
                                            href={`https://www.google.com/maps?q=${m.lat},${m.lng}`}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                                          >
                                            <ExternalLink className="size-3" /> Maps
                                          </a>
                                        ) : (
                                          <span className="text-muted-foreground/40 text-xs">—</span>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </Section>
                    )}
                  </div>
                ) : (
                  <Section title="Salesman / BA performance">
                    <Table
                      head={["Member", "Role", "Sales", "Visits", "Productive", "Collections", "Present", "Leaves", "Holidays"]}
                      rows={teamRows.map((t) => [
                        t.name,
                        t.designation,
                        inr(t.sales),
                        String(t.visits),
                        String(t.productive),
                        inr(t.collections),
                        String(t.presentDays),
                        String(t.leaveDays),
                        String(t.holidays),
                      ])}
                      detail={(i) => {
                        const t = teamRows[i]!;
                        const orderDetailRows = secondary
                          .filter((o) => o.salesman_id === t.id)
                          .map((o) => [o.order_no, nameOfRetailer(o.retailer_id), o.status, inr(Number(o.total_amount ?? 0)), dt(o.created_at)]);
                        const baDetailRows = (data?.baSales ?? [])
                          .filter((b) => b.ba_id === t.id)
                          .map((b) => {
                            const prod = (b as { products?: { name?: string | null } | null }).products?.name ?? "Counter Sale";
                            return ["BA Sale", prod, `${b.qty} pcs`, inr(Number(b.amount ?? 0)), dt(b.sale_date)];
                          });
                        const distVisitDetailRows = distVisits
                          .filter((dv) => dv.salesman_id === t.id)
                          .map((dv) => ["Dist Visit", dv.distributor_name || "Distributor", "Visited", "—", dt(dv.visited_at)]);
                        const rows = [...orderDetailRows, ...baDetailRows, ...distVisitDetailRows];
                        return (
                          <MiniDetail
                            stats={[
                              ["Sales", inr(t.sales)],
                              ["Visits", `${t.productive}/${t.retailerVisits} retailer · ${t.distVisits} distributor`],
                              ["Collections", inr(t.collections)],
                              ["Present", String(t.presentDays)],
                              ["Leaves", String(t.leaveDays)],
                              ["Holidays", String(t.holidays)],
                            ]}
                            head={["Order / Entry", "Party / Product", "Status / Qty", "Value", "Date"]}
                            rows={rows}
                          />
                        );
                      }}
                    />
                  </Section>
                )}
              </div>
            </TabsContent>

            <TabsContent value="orders">
              <Section title="Recent orders">
                <Table
                  head={["Order", "Type", "Party", "Status", "Value", "Date"]}
                  rows={orders
                    .slice(0, 100)
                    .map((o) => [
                      o.order_no,
                      o.kind,
                      o.retailer_id
                        ? nameOfRetailer(o.retailer_id)
                        : o.distributor_id
                          ? nameOfDist(o.distributor_id)
                          : nameOfCsa(o.csa_id),
                      o.status,
                      inr(Number(o.total_amount ?? 0)),
                      new Date(o.created_at).toLocaleDateString("en-IN"),
                    ])}
                  detail={(i) => {
                    const o = orders[i]!;
                    return (
                      <MiniDetail
                        stats={[
                          ["Order value", inr(Number(o.total_amount ?? 0))],
                          ["Status", o.status],
                          ["Type", o.kind],
                          ["Booked by", nameOfUser(o.salesman_id)],
                        ]}
                        head={["Party", "Distributor", "CSA", "Date"]}
                        rows={[[partyOf(o), nameOfDist(o.distributor_id), nameOfCsa(o.csa_id), dt(o.created_at)]]}
                      />
                    );
                  }}
                />
                <p className="mt-2 text-[11px] text-muted-foreground">
                  Booked by: {orders.length ? nameOfUser(orders[0]?.salesman_id ?? null) : "—"} and team
                </p>
              </Section>
            </TabsContent>
          </Tabs>
        </>
      )}
    </Shell>
  );
}

function Table({
  head,
  rows,
  detail,
}: {
  head: string[];
  rows: string[][];
  detail?: (rowIndex: number) => ReactNode;
}) {
  const [open, setOpen] = useState<number | null>(null);
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">No data assigned yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border/60 text-left text-xs uppercase tracking-wide text-muted-foreground">
            {head.map((h) => (
              <th key={h} className="whitespace-nowrap px-2 py-2 font-medium">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {rows.map((r, i) => (
            <Fragment key={i}>
              <tr
                onClick={detail ? () => setOpen(open === i ? null : i) : undefined}
                className={detail ? "cursor-pointer hover:bg-muted/50" : undefined}
              >
                {r.map((c, j) => (
                  <td key={j} className="whitespace-nowrap px-2 py-2">{c}</td>
                ))}
              </tr>
              {detail && open === i ? (
                <tr>
                  <td colSpan={head.length} className="bg-muted/30 px-2 py-3">
                    {detail(i)}
                  </td>
                </tr>
              ) : null}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MiniDetail({ stats, head, rows }: { stats: [string, string][]; head: string[]; rows: string[][] }) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {stats.map(([k, v]) => (
          <div key={k} className="rounded-xl border border-border/60 bg-background px-3 py-1.5">
            <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{k}</p>
            <p className="text-sm font-semibold">{v}</p>
          </div>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">No transactions recorded yet.</p>
      ) : (
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left uppercase tracking-wide text-muted-foreground">
              {head.map((h) => (
                <th key={h} className="whitespace-nowrap px-2 py-1 font-medium">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {rows.slice(0, 50).map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j} className="whitespace-nowrap px-2 py-1">{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
