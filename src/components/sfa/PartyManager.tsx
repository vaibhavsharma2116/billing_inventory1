import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Section } from "@/components/sfa/Shell";
import { buildDistributorCsaMap, fetchDistributorCsaLinks } from "@/lib/distributor-csa";
import { saveDistributorCsas } from "@/lib/distributor-csa.functions";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

type Party = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  address: string | null;
  shipping_address?: string | null;
  city: string | null;
  state: string | null;
  csa_id?: string | null;
  depot_id?: string | null;
};

const empty = {
  name: "",
  phone: "",
  email: "",
  gstin: "",
  address: "",
  shipping_address: "",
  city: "",
  state: "",
  parentId: "",
};

export function PartyManager() {
  const qc = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ["admin-party-network"],
    queryFn: async () => {
      const [d, c, dep, linkRes] = await Promise.all([
        supabase
          .from("distributors")
          .select("*")
          .order("name"),
        supabase
          .from("csas")
          .select("*")
          .order("name"),
        supabase
          .from("depots")
          .select("*")
          .order("name"),
        fetchDistributorCsaLinks(),
      ]);
      const distributors = (d.data ?? []) as Party[];
      return {
        distributors,
        csas: (c.data ?? []) as Party[],
        depots: (dep.data ?? []) as Party[],
        distCsaMap: buildDistributorCsaMap(distributors, linkRes.links),
        multiCsaReady: linkRes.tableReady,
      };
    },
  });

  return (
    <div className="space-y-4">
      <PartyBlock
        kind="depot"
        title="Master Depots"
        parentLabel={null}
        parents={[]}
        rows={(data?.depots ?? []) as Party[]}
        parentName={() => "Mapped to Company"}
        isLoading={isLoading}
        onDone={() => qc.invalidateQueries({ queryKey: ["admin-party-network"] })}
      />
      <PartyBlock
        kind="csa"
        title="CSA / Super Stockist"
        parentLabel="Map to Master Depot"
        parents={(data?.depots ?? []).map((d) => ({ id: d.id, name: d.name }))}
        rows={data?.csas ?? []}
        parentName={(row) => (data?.depots ?? []).find((d) => d.id === row.depot_id)?.name ?? null}
        isLoading={isLoading}
        onDone={() => qc.invalidateQueries({ queryKey: ["admin-party-network"] })}
      />
      <PartyBlock
        kind="distributor"
        title="Distributors"
        parentLabel="Map to CSA(s)"
        parents={(data?.csas ?? []).map((c) => ({ id: c.id, name: c.name }))}
        rows={data?.distributors ?? []}
        parentName={(row) => (data?.csas ?? []).find((c) => c.id === row.csa_id)?.name ?? null}
        multiParentIds={(row) => data?.distCsaMap.get(row.id) ?? (row.csa_id ? [row.csa_id] : [])}
        isLoading={isLoading}
        onDone={() => qc.invalidateQueries({ queryKey: ["admin-party-network"] })}
      />
    </div>
  );
}

function PartyBlock({
  kind,
  title,
  parentLabel,
  parents,
  rows,
  parentName,
  multiParentIds,
  isLoading,
  onDone,
}: {
  kind: "csa" | "distributor" | "depot";
  title: string;
  parentLabel: string | null;
  parents: { id: string; name: string }[];
  rows: Party[];
  parentName: (row: Party) => string | null;
  multiParentIds?: (row: Party) => string[];
  isLoading: boolean;
  onDone: () => void;
}) {

  const table = kind === "csa" ? "csas" : kind === "depot" ? "depots" : "distributors";
  const parentKey = kind === "csa" ? "depot_id" : "csa_id";
  const isMultiCsa = kind === "distributor" && Boolean(parentLabel);

  const [form, setForm] = useState({ ...empty });
  const [selectedCsaIds, setSelectedCsaIds] = useState<string[]>([]);
  const [editId, setEditId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const toggleCsaId = (id: string, checked: boolean) => {
    setSelectedCsaIds((prev) => {
      const next = checked ? Array.from(new Set([...prev, id])) : prev.filter((x) => x !== id);
      setForm((f) => {
        if (checked && !f.parentId) return { ...f, parentId: id };
        if (!checked && f.parentId === id) return { ...f, parentId: next[0] ?? "" };
        return f;
      });
      return next;
    });
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.name, r.city, r.state, r.phone, r.gstin].some((v) => (v ?? "").toLowerCase().includes(q)),
    );
  }, [rows, search]);

  const save = useMutation({
    mutationFn: async () => {
      const uniqueCsaIds = isMultiCsa
        ? Array.from(new Set([...(form.parentId ? [form.parentId] : []), ...selectedCsaIds]))
        : [];
      const primaryCsa = isMultiCsa
        ? form.parentId && uniqueCsaIds.includes(form.parentId)
          ? form.parentId
          : (uniqueCsaIds[0] ?? null)
        : null;

      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        gstin: form.gstin.trim() || null,
        address: form.address.trim() || null,
        shipping_address: form.shipping_address.trim() || null,
        city: form.city.trim() || null,
        state: form.state.trim() || null,
      };
      if (parentLabel) payload[parentKey] = isMultiCsa ? primaryCsa : form.parentId || null;

      let targetId = editId;
      if (editId) {
        const res = await supabase.from(table).update(payload as never).eq("id", editId);
        if (res.error) throw new Error(res.error.message);
      } else {
        const res = await supabase.from(table).insert(payload as never).select("id").single();
        if (res.error) throw new Error(res.error.message);
        targetId = (res.data as { id: string } | null)?.id ?? null;
      }

      if (isMultiCsa && targetId) {
        await saveDistributorCsas({
          data: {
            distributorId: targetId,
            csaIds: uniqueCsaIds,
            primaryCsaId: primaryCsa,
          },
        });
      }
    },
    onSuccess: () => {
      toast.success(editId ? "Details updated" : "Party created");
      setForm({ ...empty });
      setSelectedCsaIds([]);
      setEditId(null);
      onDone();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const res = await supabase.from(table).delete().eq("id", id);
      if (res.error) {
        const msg = res.error.message || "";
        if (/foreign key|violates/i.test(msg)) {
          throw new Error(
            "This record is linked to existing orders, stock or users. Unlink those first, then remove it.",
          );
        }
        throw new Error(msg);
      }
    },
    onSuccess: (_d, id) => {
      toast.success("Record removed");
      if (editId === id) {
        setEditId(null);
        setForm({ ...empty });
      }
      onDone();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const startEdit = (r: Party) => {
    setEditId(r.id);
    setForm({
      name: r.name ?? "",
      phone: r.phone ?? "",
      email: r.email ?? "",
      gstin: r.gstin ?? "",
      address: r.address ?? "",
      shipping_address: (r as any).shipping_address ?? "",
      city: r.city ?? "",
      state: r.state ?? "",
      parentId: (kind === "csa" ? r.depot_id : r.csa_id) ?? "",
    });
    if (isMultiCsa) {
      const linked = multiParentIds ? multiParentIds(r) : r.csa_id ? [r.csa_id] : [];
      setSelectedCsaIds(linked);
    }
  };

  return (
    <Section title={`${title} (${rows.length})`}>
      <div className="space-y-4 p-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Business name" value={form.name} onChange={(v) => set("name", v)} />
          <Field label="Mobile no" value={form.phone} onChange={(v) => set("phone", v)} />
          <Field label="Email id" type="email" value={form.email} onChange={(v) => set("email", v)} />
          <Field label="GST no" value={form.gstin} onChange={(v) => set("gstin", v)} />
          <Field label="Billing address" value={form.address} onChange={(v) => set("address", v)} />
          <Field label="Shipping address (Godown / Delivery)" value={form.shipping_address} onChange={(v) => set("shipping_address", v)} placeholder="Blank chhodne par billing address use hoga" />
          <Field label="City" value={form.city} onChange={(v) => set("city", v)} />
          <Field label="State" value={form.state} onChange={(v) => set("state", v)} />
          {parentLabel ? (
            isMultiCsa ? (
              <div className="space-y-2 sm:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label>{parentLabel} (Multiple CSAs allowed)</Label>
                  <span className="text-[11px] text-muted-foreground">
                    Selected: {selectedCsaIds.length}
                  </span>
                </div>
                <div className="grid gap-2 rounded-lg border border-border/70 bg-muted/20 p-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {parents.map((p) => {
                    const checked = selectedCsaIds.includes(p.id);
                    const isPrimary = form.parentId === p.id;
                    return (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-xs"
                      >
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(v) => toggleCsaId(p.id, Boolean(v))}
                          />
                          <span className="truncate font-medium">{p.name}</span>
                        </label>
                        {checked ? (
                          <button
                            type="button"
                            onClick={() => set("parentId", p.id)}
                            className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              isPrimary
                                ? "bg-primary text-primary-foreground"
                                : "border border-border text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {isPrimary ? "Primary" : "Set Primary"}
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label>{parentLabel}</Label>
                <Select value={form.parentId} onValueChange={(v) => set("parentId", v)}>
                  <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
                  <SelectContent>
                    {parents.map((p) => (
                      <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )
          ) : null}

        </div>

        <div className="flex gap-2">
          <Button disabled={!form.name.trim() || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? "Saving…" : editId ? "Update details" : `Create ${kind === "csa" ? "CSA" : kind === "depot" ? "master depot" : "distributor"}`}
          </Button>
          {editId ? (
            <Button variant="outline" onClick={() => { setEditId(null); setForm({ ...empty }); setSelectedCsaIds([]); }}>
              Cancel
            </Button>
          ) : null}
        </div>

        <Input
          placeholder="Search by name, city, GST or mobile"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        <div className="space-y-2">
          {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
          {filtered.map((r) => (
            <div key={r.id} className="flex flex-wrap items-start justify-between gap-2 rounded-2xl border border-border/60 p-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{r.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {[r.address, r.city, r.state].filter(Boolean).join(", ") || "Address not added"}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {r.phone || "No mobile"} · {r.email || "No email"} · GST {r.gstin || "—"}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {isMultiCsa && multiParentIds ? (
                  (() => {
                    const ids = multiParentIds(r);
                    if (ids.length === 0) return <Badge variant="outline">No CSA</Badge>;
                    return ids.map((cid) => {
                      const cName = parents.find((p) => p.id === cid)?.name ?? "CSA";
                      const isPrimary = cid === r.csa_id;
                      return (
                        <Badge key={cid} variant={isPrimary ? "secondary" : "outline"}>
                          {cName}
                          {ids.length > 1 && isPrimary ? " (Primary)" : ""}
                        </Badge>
                      );
                    });
                  })()
                ) : (
                  <Badge variant={parentName(r) ? "secondary" : "outline"}>
                    {parentName(r) ?? (kind === "csa" ? "No depot" : "No CSA")}
                  </Badge>
                )}
                <Button size="sm" variant="outline" onClick={() => startEdit(r)}>Edit</Button>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button size="sm" variant="destructive" disabled={remove.isPending}>Remove</Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Remove {r.name}?</AlertDialogTitle>
                      <AlertDialogDescription>
                        This permanently deletes this record from the master data. It cannot be undone.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction onClick={() => remove.mutate(r.id)}>Remove</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            </div>
          ))}
          {!isLoading && filtered.length === 0 ? (
            <p className="text-sm text-muted-foreground">No records yet.</p>
          ) : null}
        </div>
      </div>
    </Section>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <Input type={type} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </div>
  );
}
