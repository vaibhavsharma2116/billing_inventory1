export type VisitMeta = {
  out?: string | null | undefined;
  lat?: number | null | undefined;
  lng?: number | null | undefined;
  orderId?: string | null | undefined;
};

const VISIT_META_PREFIX = "[visit|";
const VISIT_META_REGEX = /\[visit\|([^\]]+)\]/g;

/**
 * Strip embedded visit metadata markers so salesman/admin notes always render cleanly.
 */
export function stripVisitMeta(notes: string | null | undefined): string {
  if (!notes) return "";
  return notes
    .replace(VISIT_META_REGEX, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" · ");
}

/**
 * Append compact visit metadata tag when extended schema columns are not yet present.
 */
export function appendVisitMeta(notes: string | null | undefined, meta: VisitMeta): string | null {
  const parts: string[] = [];
  if (meta.out) parts.push(`out=${meta.out}`);
  if (typeof meta.lat === "number" && Number.isFinite(meta.lat)) parts.push(`lat=${meta.lat.toFixed(6)}`);
  if (typeof meta.lng === "number" && Number.isFinite(meta.lng)) parts.push(`lng=${meta.lng.toFixed(6)}`);
  if (meta.orderId) parts.push(`oid=${meta.orderId}`);
  const clean = stripVisitMeta(notes);
  if (parts.length === 0) return clean || null;
  const tag = `${VISIT_META_PREFIX}${parts.join("|")}]`;
  return clean ? `${clean}\n${tag}` : tag;
}

/**
 * Parse embedded visit metadata from notes (used as graceful fallback alongside explicit DB columns).
 */
export function parseVisitMeta(notes: string | null | undefined): VisitMeta {
  const result: VisitMeta = {};
  if (!notes) return result;
  const match = notes.match(/\[visit\|([^\]]+)\]/);
  if (!match || !match[1]) return result;
  for (const token of match[1].split("|")) {
    const eq = token.indexOf("=");
    if (eq < 0) continue;
    const k = token.slice(0, eq).trim();
    const v = token.slice(eq + 1).trim();
    if (!v) continue;
    if (k === "out") result.out = v;
    else if (k === "lat") {
      const n = Number(v);
      if (Number.isFinite(n)) result.lat = n;
    } else if (k === "lng") {
      const n = Number(v);
      if (Number.isFinite(n)) result.lng = n;
    } else if (k === "oid") {
      result.orderId = v;
    }
  }
  return result;
}

/**
 * Prevent repeated "— under X (CSA)" suffix piling up when repeating a historical distributor visit.
 */
export function cleanDistributorBaseName(name: string): string {
  return name.replace(/(?:\s*—\s*under\s+[^—]+?\(CSA\))+\s*$/i, "").trim();
}
