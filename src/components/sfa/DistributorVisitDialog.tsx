import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Building2 } from "lucide-react";
import { useMe } from "@/hooks/useAuth";
import { useMappedCsas } from "@/hooks/useMappedCsas";
import { tryGetPosition } from "@/hooks/useLocationTracking";
import { recordAutoVisit } from "@/lib/visit-tracking.functions";
import { cleanDistributorBaseName } from "@/lib/visit-meta";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

export function DistributorVisitDialog({
  invalidateKeys = ["salesman-day"],
  trigger,
  initialName = "",
  initialPhone = "",
  initialAddress = "",
}: {
  invalidateKeys?: string[] | undefined;
  trigger?: React.ReactNode | undefined;
  initialName?: string;
  initialPhone?: string;
  initialAddress?: string;
}) {
  const { data: me } = useMe();
  const qc = useQueryClient();
  const saveAutoVisit = useServerFn(recordAutoVisit);
  const [open, setOpen] = useState(false);
  const openedAtRef = useRef<string | null>(null);
  const gpsRef = useRef<{ lat: number; lng: number; accuracy: number | null } | null>(null);

  useEffect(() => {
    if (!open) {
      openedAtRef.current = null;
      gpsRef.current = null;
      return;
    }
    openedAtRef.current = new Date().toISOString();
    let cancelled = false;
    void tryGetPosition().then((pos) => {
      if (cancelled || !pos) return;
      gpsRef.current = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
      };
    });
    return () => {
      cancelled = true;
    };
  }, [open]);
  
  const { data: csas = [] } = useMappedCsas(open);

  const [partyId, setPartyId] = useState<string>("none");
  const [name, setName] = useState(initialName);
  const [phone, setPhone] = useState(initialPhone);
  const [address, setAddress] = useState(initialAddress);
  const [notes, setNotes] = useState("");

  const reset = () => {
    setPartyId("none");
    setName(initialName);
    setPhone(initialPhone);
    setAddress(initialAddress);
    setNotes("");
  };

  const save = useMutation({
    mutationFn: async () => {
      const userId = me?.profile?.id;
      if (!userId) throw new Error("Not signed in");
      
      const pickedCsa = partyId && partyId !== "none" ? csas.find((c) => c.id === partyId) : null;
      let finalName = "";
      
      const trimmedName = cleanDistributorBaseName(name.trim());
      if (pickedCsa && trimmedName) {
        finalName = `${trimmedName} — under ${pickedCsa.name} (CSA)`;
      } else if (pickedCsa) {
        finalName = `${pickedCsa.name} (CSA)`;
      } else if (trimmedName) {
        finalName = trimmedName;
      }

      if (!finalName) throw new Error("Please select a CSA or type the distributor name");

      const livePos = gpsRef.current ? null : await tryGetPosition();
      const coords =
        gpsRef.current ??
        (livePos
          ? {
              lat: livePos.coords.latitude,
              lng: livePos.coords.longitude,
              accuracy: Number.isFinite(livePos.coords.accuracy) ? livePos.coords.accuracy : null,
            }
          : null);

      await saveAutoVisit({
        data: {
          distributorVisitName: finalName,
          phone: phone.trim() || null,
          address: address.trim() || null,
          checkedInAt: openedAtRef.current ?? new Date().toISOString(),
          checkedOutAt: new Date().toISOString(),
          lat: coords?.lat ?? null,
          lng: coords?.lng ?? null,
          accuracy: coords?.accuracy ?? null,
          productive: false,
          notes: notes.trim() || null,
        },
      });
    },
    onSuccess: () => {
      toast.success("Visit saved successfully");
      setOpen(false);
      reset();
      invalidateKeys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button variant="outline" size="sm">
            <Building2 className="size-4" /> Add Visit
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record Party Visit</DialogTitle>
          <DialogDescription>
            Record today&apos;s visit. It is counted in your daily visits.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>CSA</Label>
            <Select value={partyId} onValueChange={setPartyId}>
              <SelectTrigger>
                <SelectValue placeholder="Select mapped CSA" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">None / Not a CSA</SelectItem>
                {csas.map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    {d.name}{d.city ? ` — ${d.city}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label>Distributor firm name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Type distributor name manually" />
          </div>

          <div className="space-y-1.5">
            <Label>Mobile number</Label>
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit number" inputMode="tel" />
          </div>

          <div className="space-y-1.5">
            <Label>Address</Label>
            <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Shop / godown address" />
          </div>

          <div className="space-y-1.5">
            <Label>Remark</Label>
            <Textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Discussion, stock position, payment, next action…"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          <Button disabled={save.isPending} onClick={() => save.mutate()}>Save visit</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
