const CATEGORY_ALIASES: Record<string, string> = {
  lip: "LIPS",
  lips: "LIPS",
  lipstick: "LIPS",
  nail: "NAILS",
  nails: "NAILS",
  face: "FACE",
  eye: "EYE",
  eyes: "EYE",
  eyeliner: "EYE",
  skincare: "SKINCARE",
  "skin care": "SKINCARE",
  serum: "SKINCARE",
  serums: "SKINCARE",
};

/**
 * Unify inconsistent SKU category labels (e.g. "Nails", "NAIL", "NAILS" -> "NAILS"; "Skin care", "Serum" -> "SKINCARE").
 */
export function normalizeCategory(raw: string | null | undefined): string {
  const cleaned = (raw ?? "").trim().replace(/\s+/g, " ");
  if (!cleaned) return "UNCATEGORIZED";
  const mapped = CATEGORY_ALIASES[cleaned.toLowerCase()];
  return mapped ?? cleaned.toUpperCase();
}

const NORTH_STATES = new Set([
  "delhi",
  "new delhi",
  "uttar pradesh",
  "up",
  "west up",
  "west uttar pradesh",
  "east uttar pradesh",
  "haryana",
  "punjab",
  "uttarakhand",
  "uttaranchal",
  "himachal pradesh",
  "jammu and kashmir",
  "jammu & kashmir",
  "chandigarh",
  "rajasthan",
  "ladakh",
]);

const WEST_STATES = new Set([
  "maharashtra",
  "gujarat",
  "goa",
  "madhya pradesh",
  "mp",
  "chhattisgarh",
  "dadra and nagar haveli",
  "daman and diu",
]);

const SOUTH_STATES = new Set([
  "karnataka",
  "tamil nadu",
  "kerala",
  "telangana",
  "andhra pradesh",
  "puducherry",
  "pondicherry",
]);

const EAST_STATES = new Set([
  "west bengal",
  "odisha",
  "orissa",
  "bihar",
  "jharkhand",
  "assam",
  "sikkim",
  "tripura",
  "meghalaya",
  "manipur",
  "nagaland",
  "arunachal pradesh",
  "mizoram",
]);

const CITY_STATE_HINTS: Record<string, string> = {
  delhi: "Delhi",
  "new delhi": "Delhi",
  "west delhi": "Delhi",
  "east delhi": "Delhi",
  "central delhi": "Delhi",
  ghaziabad: "Uttar Pradesh",
  sahibabad: "Uttar Pradesh",
  noida: "Uttar Pradesh",
  lucknow: "Uttar Pradesh",
  meerut: "Uttar Pradesh",
  kanpur: "Uttar Pradesh",
  aligarh: "Uttar Pradesh",
  agra: "Uttar Pradesh",
  ludhiana: "Punjab",
  jalandhar: "Punjab",
  amritsar: "Punjab",
  mumbai: "Maharashtra",
  pune: "Maharashtra",
  nashik: "Maharashtra",
  thane: "Maharashtra",
  aurangabad: "Maharashtra",
  "chhatrapati sambhajinagar": "Maharashtra",
  indore: "Madhya Pradesh",
  bhopal: "Madhya Pradesh",
  jaipur: "Rajasthan",
  ahmedabad: "Gujarat",
  surat: "Gujarat",
  bengaluru: "Karnataka",
  bangalore: "Karnataka",
  hyderabad: "Telangana",
  chennai: "Tamil Nadu",
  kolkata: "West Bengal",
  patna: "Bihar",
};

export function toTitleCase(raw: string | null | undefined): string {
  const cleaned = (raw ?? "").trim().replace(/\s+/g, " ");
  if (!cleaned) return "";
  return cleaned.toLowerCase().replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function resolveStateLabel(
  stateRaw: string | null | undefined,
  cityRaw?: string | null | undefined,
): string {
  const st = (stateRaw ?? "").trim().replace(/\s+/g, " ");
  if (st) {
    const low = st.toLowerCase();
    if (low === "new delhi" || low === "delhi") return "Delhi";
    if (low === "west up" || low === "west uttar pradesh") return "Uttar Pradesh";
    return toTitleCase(st);
  }
  const cLow = (cityRaw ?? "").trim().toLowerCase();
  if (cLow && CITY_STATE_HINTS[cLow]) return CITY_STATE_HINTS[cLow]!;
  return "Unspecified";
}

/**
 * Derive standard Indian sales Zone (NORTH / WEST / SOUTH / EAST) from state/city.
 */
export function zoneFromLocation(
  stateRaw: string | null | undefined,
  cityRaw?: string | null | undefined,
): string {
  const resolved = resolveStateLabel(stateRaw, cityRaw);
  const low = resolved.toLowerCase();
  if (!resolved || low === "unspecified") return "OTHER";
  if (NORTH_STATES.has(low)) return "NORTH";
  if (WEST_STATES.has(low)) return "WEST";
  if (SOUTH_STATES.has(low)) return "SOUTH";
  if (EAST_STATES.has(low)) return "EAST";
  return "OTHER";
}

/**
 * Extract shade number cleanly from product name or SKU (e.g., "LIPSTICK-10" -> "10", "LIP-MP010" -> "010").
 */
export function extractShadeNumber(
  name: string | null | undefined,
  sku?: string | null | undefined,
): string {
  const n = (name ?? "").trim();
  const dashNum = n.match(/[-#]\s*([A-Za-z]?\d+[A-Za-z]?)\s*$/);
  if (dashNum?.[1]) return dashNum[1];
  const spaceNum = n.match(/\s#?(\d{1,3})\s*$/);
  if (spaceNum?.[1]) return spaceNum[1];
  const s = (sku ?? "").trim();
  const skuTail = s.match(/(\d{1,4})\s*$/);
  return skuTail?.[1] ?? "";
}

/**
 * Return base product family name + shade display cleanly.
 */
export function formatVariantDisplay(
  name: string,
  shadeName?: string | null,
  shadeNumber?: string | null,
): string {
  const parts: string[] = [name.trim()];
  if (shadeNumber?.trim() && !name.includes(shadeNumber.trim())) {
    parts.push(`#${shadeNumber.trim()}`);
  }
  if (shadeName?.trim()) {
    parts.push(shadeName.trim());
  }
  return parts.join(" · ");
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function toIstDateStr(isoOrDate: string | null | undefined): string {
  if (!isoOrDate) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoOrDate.trim())) return isoOrDate.trim();
  const ms = new Date(isoOrDate).getTime();
  if (!Number.isFinite(ms)) return "";
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}
