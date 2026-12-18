import { useCallback, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Section } from "@/components/sfa/Shell";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { listAppUsers } from "@/lib/admin-users.functions";
import { isManagerRole, roleLabel, type AppRole } from "@/hooks/useAuth";

const CLEAR_VALUE = "__none__";
const MEMBER_ROLES = new Set(["salesman", "ba", "bde", "ase", "asm"]);

function rolesOf(u: { role: string; roles?: string[] }) {
  return (u.roles?.length ? u.roles : [u.role]).filter((r) => !!r && r !== "—");
}

export function ManagerAssignments() {
  const qc = useQueryClient();
  const list = useServerFn(listAppUsers);

  const [managerId, setManagerId] = useState("");
  const [distributorId, setDistributorId] = useState("");
  const [csaId, setCsaId] = useState("");
  const [memberId, setMemberId] = useState("");
  const [search, setSearch] = useState("");

  const { data: users } = useQuery({ queryKey: ["admin-app-users"], queryFn: () => list() });

  const managers = useMemo(
    () =>
      (users ?? [])
        .filter((u) => rolesOf(u).some((r) => isManagerRole(r)))
        .sort((a, b) => (a.fullName || a.email).localeCompare(b.fullName || b.email)),
    [users],
  );

  const members = useMemo(
    () =>
      (users ?? [])
        .filter((u) => rolesOf(u).some((r) => MEMBER_ROLES.has(r)))
        .sort((a, b) => (a.fullName || a.email).localeCompare(b.fullName || b.email)),
    [users],
  );

  const { data: network } = useQuery({
    queryKey: ["admin-network-options"],
    queryFn: async () => {
      const [d, c] = await Promise.all([
        supabase.from("distributors").select("id, name").order("name"),
        supabase.from("csas").select("id, name").order("name"),
      ]);
      return { distributors: d.data ?? [], csas: c.data ?? [] };
    },
  });

  const { data: rows } = useQuery({
    queryKey: ["manager-assignments"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("manager_assignments")
        .select("id, manager_id, distributor_id, csa_id, member_id")
        .order("created_at", { ascending: false });
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });

  const add = useMutation({
    mutationFn: async () => {
      if (!managerId) throw new Error("Select a manager");
      if (!distributorId && !csaId && !memberId) throw new Error("Pick a distributor, CSA or team member");
      const distVal = distributorId || null;
      const csaVal = csaId || null;
      const memVal = memberId || null;
      const duplicate = (rows ?? []).some(
        (r) =>
          r.manager_id === managerId &&
          (r.distributor_id ?? null) === distVal &&
          (r.csa_id ?? null) === csaVal &&
          (r.member_id ?? null) === memVal,
      );
      if (duplicate) throw new Error("This assignment already exists");
      const { error } = await supabase.from("manager_assignments").insert({
        manager_id: managerId,
        distributor_id: distVal,
        csa_id: csaVal,
        member_id: memVal,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      toast.success("Assignment added");
      setDistributorId("");
      setCsaId("");
      setMemberId("");
      qc.invalidateQueries({ queryKey: ["manager-assignments"] });
      qc.invalidateQueries({ queryKey: ["manager-scope"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("manager_assignments").delete().eq("id", id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      toast.success("Assignment removed");
      qc.invalidateQueries({ queryKey: ["manager-assignments"] });
      qc.invalidateQueries({ queryKey: ["manager-scope"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const nameOf = useCallback(
    (id: string | null, kind: "manager" | "member" | "distributor" | "csa") => {
      if (!id) return null;
      if (kind === "distributor") return (network?.distributors ?? []).find((d) => d.id === id)?.name ?? "Distributor";
      if (kind === "csa") return (network?.csas ?? []).find((c) => c.id === id)?.name ?? "CSA";
      const u = (users ?? []).find((x) => x.id === id);
      return u?.fullName || u?.email || "User";
    },
    [network, users],
  );

  const userOptionLabel = (u: NonNullable<typeof users>[number]) => {
    const mgrOrFieldRoles = rolesOf(u).map((r) => roleLabel[r as AppRole] ?? r.toUpperCase());
    return `${u.fullName || u.email}${mgrOrFieldRoles.length ? ` — ${mgrOrFieldRoles.join(", ")}` : ""}`;
  };

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const listRows = rows ?? [];
    if (!q) return listRows;
    return listRows.filter((r) => {
      const parts = [
        nameOf(r.manager_id, "manager"),
        nameOf(r.distributor_id, "distributor"),
        nameOf(r.csa_id, "csa"),
        nameOf(r.member_id, "member"),
      ];
      return parts.some((p) => (p ?? "").toLowerCase().includes(q));
    });
  }, [rows, search, nameOf]);

  return (
    <Section title={`Manager / ASM / ASE / BDE assignments (${filteredRows.length})`}>
      <p className="mb-3 text-xs text-muted-foreground">
        Yahan se kisi bhi Distributor, CSA ya Team Member ko ASM / ASE / BDE / Sales Manager se map karein. Upar ke manager apni poori downline ke saare mapped Distributor &amp; CSA reports dekhte hain.
      </p>

      <div className="grid gap-3 sm:grid-cols-2">
        <Picker
          label="Manager (ASM / ASE / BDE / Sales Manager)"
          value={managerId}
          onChange={setManagerId}
          options={managers.map((m) => ({ id: m.id, name: userOptionLabel(m) }))}
        />
        <Picker label="Distributor (optional)" value={distributorId} onChange={setDistributorId} options={network?.distributors ?? []} allowClear />
        <Picker label="CSA (optional)" value={csaId} onChange={setCsaId} options={network?.csas ?? []} allowClear />
        <Picker
          label="Team member — Salesman / BA (optional)"
          value={memberId}
          onChange={setMemberId}
          options={members.map((m) => ({ id: m.id, name: userOptionLabel(m) }))}
          allowClear
        />
      </div>

      <Button className="mt-4" disabled={add.isPending} onClick={() => add.mutate()}>
        {add.isPending ? "Saving…" : "Add assignment"}
      </Button>

      <div className="mt-4 space-y-2">
        <Input
          placeholder="Search by manager, distributor, CSA or member..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {filteredRows.map((r) => (
          <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/60 p-3 text-sm">
            <div className="min-w-0">
              <p className="truncate font-medium">{nameOf(r.manager_id, "manager")}</p>
              <div className="mt-1 flex flex-wrap gap-1">
                {r.distributor_id ? <Badge variant="secondary">{nameOf(r.distributor_id, "distributor")}</Badge> : null}
                {r.csa_id ? <Badge variant="secondary">{nameOf(r.csa_id, "csa")}</Badge> : null}
                {r.member_id ? <Badge variant="secondary">{nameOf(r.member_id, "member")}</Badge> : null}
              </div>
            </div>
            <Button size="sm" variant="ghost" disabled={remove.isPending} onClick={() => remove.mutate(r.id)}>Remove</Button>
          </div>
        ))}
        {filteredRows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No matching manager assignments.</p>
        ) : null}
      </div>
    </Section>
  );
}

function Picker({
  label,
  value,
  onChange,
  options,
  allowClear = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { id: string; name: string }[];
  allowClear?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <Select
        value={value}
        onValueChange={(v) => onChange(v === CLEAR_VALUE ? "" : v)}
      >
        <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
        <SelectContent>
          {allowClear ? <SelectItem value={CLEAR_VALUE}>— None —</SelectItem> : null}
          {options.map((o) => (
            <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
