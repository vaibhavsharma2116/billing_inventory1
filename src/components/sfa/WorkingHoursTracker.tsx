import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Clock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export const TARGET_WORK_HOURS = 9;
export const TARGET_WORK_MS = TARGET_WORK_HOURS * 60 * 60 * 1000;

export function formatDurationHms(ms: number): string {
  const safe = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function formatShortDuration(ms: number): string {
  const totalMinutes = Math.max(0, Math.floor(ms / 60000));
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

function getNotifiedStorageKey(userId: string, punchIn: string) {
  return `poppik.work9hNotified.${userId}.${punchIn}`;
}

export type WorkingHoursState = {
  hasPunchIn: boolean;
  isRunning: boolean;
  isCheckedOut: boolean;
  punchIn: string | null;
  punchOut: string | null;
  elapsedMs: number;
  elapsedText: string;
  remainingMs: number;
  progressPct: number;
  reachedNineHours: boolean;
  popupOpen: boolean;
  dismissPopup: () => void;
};

/**
 * Tracks daily completed working time from punch_in (freezing at punch_out)
 * and triggers a one-time completion pop-up when 9 working hours are reached.
 */
export function useWorkingHours({
  punchIn,
  punchOut,
  userId,
}: {
  punchIn?: string | null | undefined;
  punchOut?: string | null | undefined;
  userId?: string | null | undefined;
}): WorkingHoursState {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [popupOpen, setPopupOpen] = useState(false);

  const punchInMs = punchIn ? new Date(punchIn).getTime() : NaN;
  const punchOutMs = punchOut ? new Date(punchOut).getTime() : NaN;
  const hasPunchIn = !!punchIn && Number.isFinite(punchInMs);
  const isCheckedOut = hasPunchIn && !!punchOut && Number.isFinite(punchOutMs);
  const isRunning = hasPunchIn && !isCheckedOut;

  useEffect(() => {
    if (!isRunning) return;
    const sync = () => setNowMs(Date.now());
    sync();
    const timer = window.setInterval(sync, 1000);
    const onVisible = () => {
      if (document.visibilityState === "visible") sync();
    };
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [isRunning, punchIn]);

  const endMs = isCheckedOut ? punchOutMs : nowMs;
  const elapsedMs = hasPunchIn ? Math.max(0, endMs - punchInMs) : 0;
  const remainingMs = hasPunchIn ? Math.max(0, TARGET_WORK_MS - elapsedMs) : TARGET_WORK_MS;
  const progressPct = hasPunchIn ? Math.min(100, Math.floor((elapsedMs / TARGET_WORK_MS) * 100)) : 0;
  const reachedNineHours = hasPunchIn && elapsedMs >= TARGET_WORK_MS;

  useEffect(() => {
    if (!isRunning || !reachedNineHours || !userId || !punchIn) {
      if (!isRunning) setPopupOpen(false);
      return;
    }
    if (typeof window === "undefined") return;
    const key = getNotifiedStorageKey(userId, punchIn);
    let alreadyNotified = false;
    try {
      alreadyNotified = window.localStorage.getItem(key) === "1";
      if (!alreadyNotified) {
        window.localStorage.setItem(key, "1");
      }
    } catch {
      // Ignore storage failures and still show the popup once per mount
    }
    if (!alreadyNotified) {
      setPopupOpen(true);
      try {
        if ("Notification" in window && Notification.permission === "granted") {
          new Notification("9 Working Hours Completed — POPPiK", {
            body: "Aapke 9 ghante poore ho gaye hain. Ab aap Punch Out / Check Out kar sakte hain.",
          });
        }
      } catch {
        // Ignore browser notification restrictions
      }
    }
  }, [isRunning, reachedNineHours, userId, punchIn]);

  const dismissPopup = useCallback(() => setPopupOpen(false), []);

  return {
    hasPunchIn,
    isRunning,
    isCheckedOut,
    punchIn: punchIn ?? null,
    punchOut: punchOut ?? null,
    elapsedMs,
    elapsedText: formatDurationHms(elapsedMs),
    remainingMs,
    progressPct,
    reachedNineHours,
    popupOpen,
    dismissPopup,
  };
}

export function WorkingHoursBanner({
  state,
  className,
}: {
  state: WorkingHoursState;
  className?: string | undefined;
}) {
  if (!state.hasPunchIn || !state.punchIn) return null;

  const inLabel = new Date(state.punchIn).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
  const outLabel = state.punchOut
    ? new Date(state.punchOut).toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      })
    : "Running";

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className={cn("mt-3 rounded-xl bg-primary-foreground/10 px-4 py-3 text-primary-foreground", className)}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[11px] uppercase tracking-widest opacity-80">
          <Clock className="size-3.5" />
          Working hours today
        </span>
        {state.reachedNineHours ? (
          <Badge className="border-0 bg-emerald-500/90 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-emerald-500">
            <CheckCircle2 className="mr-1 size-3" />
            9h completed
          </Badge>
        ) : state.isCheckedOut ? (
          <Badge className="border-0 bg-primary-foreground/20 px-2 py-0.5 text-[10px] font-medium text-primary-foreground hover:bg-primary-foreground/20">
            Checked out
          </Badge>
        ) : (
          <Badge className="border-0 bg-primary-foreground/20 px-2 py-0.5 text-[10px] font-medium text-primary-foreground hover:bg-primary-foreground/20">
            On duty · {state.progressPct}%
          </Badge>
        )}
      </div>

      <div className="mt-1 flex items-baseline justify-between gap-2">
        <p className="font-mono text-2xl font-semibold tabular-nums leading-none">{state.elapsedText}</p>
        <span className="text-xs opacity-80">Target: 09:00:00</span>
      </div>

      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-primary-foreground/20">
        <div
          className={cn(
            "h-full rounded-full transition-all duration-500",
            state.reachedNineHours ? "bg-emerald-400" : "bg-primary-foreground",
          )}
          style={{ width: `${state.progressPct}%` }}
        />
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-xs opacity-85">
        <span>
          In: {inLabel} · Out: {outLabel}
        </span>
        <span>
          {state.isCheckedOut
            ? `Total: ${formatShortDuration(state.elapsedMs)}`
            : state.reachedNineHours
              ? "Ready to punch out"
              : `${formatShortDuration(Math.max(60000, state.remainingMs))} left for 9h`}
        </span>
      </div>
    </div>
  );
}

export function NineHourCompletionDialog({
  state,
  onPunchOut,
  isPending = false,
  actionLabel = "Punch Out Now",
}: {
  state: WorkingHoursState;
  onPunchOut: () => void;
  isPending?: boolean | undefined;
  actionLabel?: string | undefined;
}) {
  const inLabel = state.punchIn
    ? new Date(state.punchIn).toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      })
    : "—";

  return (
    <Dialog
      open={state.popupOpen}
      onOpenChange={(open) => {
        if (!open) state.dismissPopup();
      }}
    >
      <DialogContent onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="size-5 shrink-0" />
            9 Working Hours Poore Ho Gaye!
          </DialogTitle>
          <DialogDescription>
            Aapne aaj ke 9 ghante ka kaam poora kar liya hai. Ab aap sahi samay par Punch Out / Check Out kar sakte hain.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-xl border border-border bg-muted/50 p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Punch In: {inLabel}</span>
            <span>Shift Goal: 09:00:00</span>
          </div>
          <p className="mt-2 text-center font-mono text-3xl font-semibold tabular-nums text-foreground">
            {state.elapsedText}
          </p>
          <p className="mt-1 text-center text-xs text-muted-foreground">Completed Working Time Today</p>
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={state.dismissPopup}>
            Baad Me
          </Button>
          <Button
            disabled={isPending}
            onClick={() => {
              state.dismissPopup();
              onPunchOut();
            }}
          >
            {isPending ? "Please wait…" : actionLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

