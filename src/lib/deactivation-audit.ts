export type DeactivationAudit = {
  reason: string;
  hrName: string;
  at: string;
};

function cleanToken(v: string): string {
  return v.replace(/[|\r\n[\]]+/g, " ").replace(/\s+/g, " ").trim();
}

function nowLabel(): string {
  try {
    return new Date().toLocaleString("en-IN", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  } catch {
    return new Date().toISOString();
  }
}

export function formatDeactivationAuditLine({
  reason,
  hrName,
  at = nowLabel(),
}: {
  reason: string;
  hrName: string;
  at?: string;
}): string {
  return `[Deactivated | Reason: ${cleanToken(reason) || "—"} | By HR: ${cleanToken(hrName) || "—"} | On: ${cleanToken(at)}]`;
}

export function formatReactivationAuditLine({
  hrName,
  at = nowLabel(),
}: {
  hrName: string;
  at?: string;
}): string {
  return `[Reactivated | By HR: ${cleanToken(hrName) || "—"} | On: ${cleanToken(at)}]`;
}

export function appendAuditToNotes(
  existingNotes: string | null | undefined,
  auditLine: string,
): string {
  const prev = (existingNotes ?? "").trim();
  if (!prev) return auditLine;
  return `${prev}\n${auditLine}`;
}

export function parseLatestDeactivationAudit(
  notes: string | null | undefined,
): DeactivationAudit | null {
  if (!notes) return null;
  const regex =
    /\[Deactivated\s*\|\s*Reason:\s*([^|\]]*?)\s*\|\s*By HR:\s*([^|\]]*?)\s*\|\s*On:\s*([^\]]*?)\]/gi;
  let last: DeactivationAudit | null = null;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(notes)) !== null) {
    last = {
      reason: (m[1] ?? "").trim(),
      hrName: (m[2] ?? "").trim(),
      at: (m[3] ?? "").trim(),
    };
  }
  return last;
}
