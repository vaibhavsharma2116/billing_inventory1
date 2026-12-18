import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, ArrowLeftRight, CheckCircle2, GitMerge, Search } from "lucide-react";
import {
  getRetailerMergePreview,
  mergeDuplicateRetailer,
  type RetailerPreviewSide,
} from "@/lib/retailer-merge.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export type MergeRetailerOption = {
  id: string;
  name: string;
  city: string | null;
  retailer_type: string;
  distributor_id: string | null;
};

type DistributorOption = {
  id: string;
  name: string;
  city: string | null;
};

function normName(v: string) {
  return v.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function OutletPicker({
  label,
  tone,
  retailers,
  distMap,
  selectedId,
  excludeId,
  onSelect,
}: {
  label: string;
  tone: "remove" | "keep";
  retailers: MergeRetailerOption[];
  distMap: Map<string, DistributorOption>;
  selectedId: string;
  excludeId: string;
  onSelect: (id: string) => void;
}) {
  const [search, setSearch] = useState("");
  const selected = useMemo(
    () => retailers.find((r) => r.id === selectedId) ?? null,
    [retailers, selectedId]
  );

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = retailers.filter((r) => {
      if (r.id === excludeId) return false;
      if (!q) return true;
      const distName = r.distributor_id ? distMap.get(r.distributor_id)?.name ?? "" : "";
      return `${r.name} ${r.city ?? ""} ${distName} ${r.id}`.toLowerCase().includes(q);
    });
    return list.slice(0, 60);
  }, [retailers, distMap, excludeId, search]);

  const borderTone =
    tone === "remove"
      ? "border-destructive/40 bg-destructive/5"
      : "border-emerald-500/40 bg-emerald-500/5";

  return (
    <div className={`space-y-2 rounded-lg border p-2.5 ${borderTone}`}>
      <div className="flex items-center justify-between gap-2">
        <Label className="text-xs font-semibold">{label}</Label>
        {selected ? (
          <button
            type="button"
            onClick={() => onSelect("")}
            className="text-[11px] text-muted-foreground underline hover:text-foreground"
          >
            Clear
          </button>
        ) : null}
      </div>

      {selected ? (
        <div className="rounded-md border border-border/70 bg-background px-2.5 py-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-semibold">{selected.name}</span>
            <Badge variant="outline" className="shrink-0 text-[10px]">
              {(selected.retailer_type || "no_ba").toUpperCase()}
            </Badge>
          </div>
          <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
            {selected.city ?? "No city"} •{" "}
            {selected.distributor_id
              ? distMap.get(selected.distributor_id)?.name ?? "Mapped"
              : "Not mapped"}{" "}
            • #{selected.id.slice(0, 8)}
          </p>
        </div>
      ) : null}

      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search outlet name, city, or distributor..."
          className="h-8 bg-background pl-8 text-xs"
        />
      </div>

      <div className="max-h-36 divide-y divide-border/50 overflow-y-auto rounded-md border border-border/60 bg-background">
        {matches.length === 0 ? (
          <p className="p-2.5 text-center text-[11px] text-muted-foreground">No matching outlets</p>
        ) : (
          matches.map((r) => {
            const isSel = r.id === selectedId;
            const distName = r.distributor_id ? distMap.get(r.distributor_id)?.name : null;
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => onSelect(r.id)}
                className={`flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-muted/60 ${
                  isSel ? "bg-muted font-medium" : ""
                }`}
              >
                <div className="min-w-0">
                  <p className="truncate font-medium">{r.name}</p>
                  <p className="truncate text-[10px] text-muted-foreground">
                    {r.city ?? "—"} • {distName ?? "Unmapped"} • #{r.id.slice(0, 6)}
                  </p>
                </div>
                <Badge variant="secondary" className="shrink-0 text-[10px]">
                  {(r.retailer_type || "no_ba").toUpperCase()}
                </Badge>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

function SideSummaryCard({
  title,
  side,
  tone,
}: {
  title: string;
  side: RetailerPreviewSide;
  tone: "remove" | "keep";
}) {
  const boxClass =
    tone === "remove"
      ? "border-destructive/40 bg-destructive/5"
      : "border-emerald-500/40 bg-emerald-500/5";

  return (
    <div className={`rounded-lg border p-3 text-xs ${boxClass}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">{title}</span>
        <Badge variant={tone === "remove" ? "destructive" : "default"} className="text-[10px]">
          {side.retailerType.toUpperCase()}
        </Badge>
      </div>
      <p className="mt-1 font-medium text-foreground">{side.name}</p>
      <p className="text-[11px] text-muted-foreground">
        {side.city ?? "No city"}
        {side.area ? ` (${side.area})` : ""} • {side.phone ?? "No phone"}
      </p>
      <p className="text-[11px] text-muted-foreground">
        Dist: {side.distributorName ?? "Not mapped"}
      </p>
      {side.baNames.length > 0 ? (
        <p className="mt-0.5 text-[11px] font-medium text-primary">
          BA: {side.baNames.join(", ")}
        </p>
      ) : null}

      <div className="mt-2 grid grid-cols-3 gap-1.5 text-[11px]">
        <div className="rounded bg-background/80 px-2 py-1">
          <span className="text-muted-foreground">Visits:</span>{" "}
          <span className="font-semibold">{side.counts.visits}</span>
        </div>
        <div className="rounded bg-background/80 px-2 py-1">
          <span className="text-muted-foreground">Orders:</span>{" "}
          <span className="font-semibold">{side.counts.orders}</span>
        </div>
        <div className="rounded bg-background/80 px-2 py-1">
          <span className="text-muted-foreground">BA Stock:</span>{" "}
          <span className="font-semibold">{side.counts.ba_stock}</span>
        </div>
        <div className="rounded bg-background/80 px-2 py-1">
          <span className="text-muted-foreground">BA Sales:</span>{" "}
          <span className="font-semibold">{side.counts.ba_sales}</span>
        </div>
        <div className="rounded bg-background/80 px-2 py-1">
          <span className="text-muted-foreground">Moves:</span>{" "}
          <span className="font-semibold">{side.counts.ba_stock_moves}</span>
        </div>
        <div className="rounded bg-background/80 px-2 py-1">
          <span className="text-muted-foreground">Pay/Claim:</span>{" "}
          <span className="font-semibold">
            {side.counts.collections + side.counts.claims}
          </span>
        </div>
      </div>
    </div>
  );
}

export function MergeRetailerDialog({
  open,
  onOpenChange,
  retailers,
  distributors,
  initialSourceId = "",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  retailers: MergeRetailerOption[];
  distributors: DistributorOption[];
  initialSourceId?: string;
}) {
  const qc = useQueryClient();
  const [sourceId, setSourceId] = useState(initialSourceId);
  const [targetId, setTargetId] = useState("");
  const [fillMissingFields, setFillMissingFields] = useState(true);

  useEffect(() => {
    if (!open) return;
    setSourceId(initialSourceId || "");
    setTargetId("");
    setFillMissingFields(true);
  }, [open, initialSourceId]);

  const distMap = useMemo(
    () => new Map(distributors.map((d) => [d.id, d])),
    [distributors]
  );

  // Auto-detect outlets that currently share the exact same normalized name
  const duplicateGroups = useMemo(() => {
    const groups = new Map<string, MergeRetailerOption[]>();
    for (const r of retailers) {
      const k = normName(r.name || "");
      if (!k) continue;
      const arr = groups.get(k) ?? [];
      arr.push(r);
      groups.set(k, arr);
    }
    return Array.from(groups.values()).filter((g) => g.length >= 2);
  }, [retailers]);

  const canPreview = Boolean(sourceId && targetId && sourceId !== targetId);

  const {
    data: preview,
    isLoading: previewLoading,
    error: previewError,
  } = useQuery({
    queryKey: ["retailer-merge-preview", sourceId, targetId],
    enabled: open && canPreview,
    queryFn: () => getRetailerMergePreview({ data: { sourceId, targetId } }),
  });

  const mergeMutation = useMutation({
    mutationFn: () =>
      mergeDuplicateRetailer({
        data: { sourceId, targetId, fillMissingFields },
      }),
    onSuccess: (res) => {
      toast.success(
        `Merged "${res.sourceName}" into "${res.targetName}" (${res.totalMoved} records moved)`
      );
      qc.invalidateQueries({ queryKey: ["retailer-mapping"] });
      qc.invalidateQueries({ queryKey: ["admin-dash"] });
      qc.invalidateQueries({ queryKey: ["salesman-day"] });
      qc.invalidateQueries({ queryKey: ["booking-master"] });
      qc.invalidateQueries({ queryKey: ["retailer-edit"] });
      qc.invalidateQueries({ queryKey: ["users-admin"] });
      qc.invalidateQueries({ queryKey: ["ba-dash"] });
      qc.invalidateQueries({ queryKey: ["retailer-detail"] });
      onOpenChange(false);
    },
    onError: (e: Error) => {
      toast.error(e.message || "Merge failed");
    },
  });

  const pickSuggestedGroup = (group: MergeRetailerOption[]) => {
    const sorted = [...group].sort((a, b) => {
      const aScore = (a.distributor_id ? 2 : 0) + (a.retailer_type !== "no_ba" ? 1 : 0);
      const bScore = (b.distributor_id ? 2 : 0) + (b.retailer_type !== "no_ba" ? 1 : 0);
      return bScore - aScore;
    });
    const first = sorted[0];
    const second = sorted[1];
    if (!first || !second) return;
    setTargetId(first.id);
    setSourceId(second.id);
  };

  const handleSwap = () => {
    const prevSource = sourceId;
    setSourceId(targetId);
    setTargetId(prevSource);
  };

  const totalToMove = preview
    ? Object.values(preview.source.counts).reduce((s, n) => s + n, 0)
    : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <GitMerge className="h-5 w-5 text-primary" />
            Merge Duplicate Outlet
          </DialogTitle>
          <DialogDescription>
            Duplicate outlet ki saari visits, orders, BA stock/sales, stock moves, collections, claims aur mapped BAs ko Primary outlet me safely transfer karke duplicate delete karein.
          </DialogDescription>
        </DialogHeader>

        {duplicateGroups.length > 0 ? (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 text-xs">
            <p className="mb-1.5 font-medium text-amber-800 dark:text-amber-300">
              Same-name outlets detected ({duplicateGroups.length}) — click to load:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {duplicateGroups.map((g) => {
                const first = g[0];
                if (!first) return null;
                return (
                  <button
                    key={first.id}
                    type="button"
                    onClick={() => pickSuggestedGroup(g)}
                    className="rounded-md border border-amber-500/40 bg-background px-2 py-1 text-[11px] font-medium hover:bg-amber-500/10"
                  >
                    {first.name} ({g.length})
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_auto_1fr] md:items-start">
          <OutletPicker
            label="1. Duplicate Outlet (Delete hoga)"
            tone="remove"
            retailers={retailers}
            distMap={distMap}
            selectedId={sourceId}
            excludeId={targetId}
            onSelect={setSourceId}
          />

          <div className="flex justify-center md:pt-16">
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={handleSwap}
              disabled={!sourceId && !targetId}
              title="Swap Duplicate and Primary outlet"
            >
              <ArrowLeftRight className="h-4 w-4" />
            </Button>
          </div>

          <OutletPicker
            label="2. Primary Outlet (Keep / Safe rahega)"
            tone="keep"
            retailers={retailers}
            distMap={distMap}
            selectedId={targetId}
            excludeId={sourceId}
            onSelect={setTargetId}
          />
        </div>

        {canPreview ? (
          <div className="space-y-3 border-t border-border/60 pt-3">
            {previewLoading ? (
              <p className="text-xs text-muted-foreground">
                Checking visits, orders, BA stock & sales preview...
              </p>
            ) : previewError ? (
              <p className="text-xs text-destructive">
                {(previewError as Error).message || "Could not load merge preview"}
              </p>
            ) : preview ? (
              <>
                {preview.warnings.length > 0 ? (
                  <div className="space-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-900 dark:text-amber-200">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      Dhyan dein (Mismatch Check):
                    </div>
                    {preview.warnings.map((w, idx) => (
                      <p key={idx} className="pl-5 text-[11px]">
                        • {w}
                      </p>
                    ))}
                  </div>
                ) : (
                  <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    No city/phone/distributor conflict detected.
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <SideSummaryCard
                    title="Merge From (Delete)"
                    side={preview.source}
                    tone="remove"
                  />
                  <SideSummaryCard
                    title="Merge Into (Keep)"
                    side={preview.target}
                    tone="keep"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-xs">
                  <label className="flex cursor-pointer items-center gap-2">
                    <Checkbox
                      checked={fillMissingFields}
                      onCheckedChange={(v) => setFillMissingFields(Boolean(v))}
                    />
                    <span>
                      Primary outlet ke khali fields (address/phone/city/distributor) duplicate se auto-fill karein
                    </span>
                  </label>
                  <Badge variant="secondary" className="shrink-0">
                    {totalToMove} records transfer
                  </Badge>
                </div>
              </>
            ) : null}
          </div>
        ) : null}

        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={mergeMutation.isPending}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => mergeMutation.mutate()}
            disabled={!canPreview || previewLoading || Boolean(previewError) || mergeMutation.isPending}
          >
            <GitMerge className="mr-1.5 h-4 w-4" />
            {mergeMutation.isPending
              ? "Merging..."
              : `Merge & Delete Duplicate${preview ? ` (${totalToMove} moved)` : ""}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
