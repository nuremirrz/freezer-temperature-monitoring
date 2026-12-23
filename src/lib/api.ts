/**
 * Client-side view of the pilot API (`src/app/api/*`).
 *
 * These types mirror what the route handlers actually return, so the UI reads
 * live database rows instead of the generated demo data in `src/data/`.
 */

export type UnitStatus = "normal" | "alert" | "offline";
export type LocationStatus = UnitStatus;
export type UnitType = "freezer" | "walk_in_freezer" | "walk_in_cooler" | "ac";
export type AlertType = "temp_out_of_range" | "offline" | "not_cooling";
export type Trend = "rising" | "falling" | "stable" | "unknown";

export interface StatusCounts {
  normal: number;
  alert: number;
  offline: number;
}

export interface LocationSummary {
  id: string;
  name: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  lat: number;
  lng: number;
  timezone: string;
  status: LocationStatus;
  unitsTotal: number;
  unitCounts: StatusCounts;
}

/**
 * The header above the locations list.
 *
 * Restaurants with nothing installed are counted apart rather than folded into offline. They
 * are offline in the sense that nothing is reporting, but there are dozens of them and three
 * of the real kind: mixed together, a sensor that actually went quiet would vanish into the
 * crowd, and "Offline" would stop being a number worth reading.
 */
export interface LocationsSummary extends StatusCounts {
  comingSoon: number;
}

export interface LocationsResponse {
  locations: LocationSummary[];
  summary: LocationsSummary;
}

export interface LastReading {
  /// What the unit is judged by: the room for an AC, the probe for cold storage.
  tempF: number;
  /// Air leaving the duct, from the same uplink. Null on cold storage, which has no duct, and
  /// on an air conditioner wired without a probe.
  probeTempF: number | null;
  measuredAt: string;
}

export interface ActiveAlert {
  id: string;
  type: AlertType;
  openedAt: string;
  peakTempF: number | null;
}

export interface SensorInfo {
  id: string;
  devEui: string;
  nodeType: string | null;
  /** Hardware model from the client's inventory, e.g. "LHT65N-NE117" */
  model: string | null;
  /** Installer's label for the probe, e.g. "AC1-kitchen" */
  label: string | null;
  /** Device id in The Things Network, e.g. "bk6816-norco-ac1" */
  ttnDeviceId: string | null;
  channel: number;
  expectedIntervalSec: number;
  batteryV: number | null;
  batteryPct: number | null;
  batStatus: string | null;
  ambientTempF: number | null;
  ambientHum: number | null;
  /** Supply air from the duct probe — kept for AC units, which are judged by the room instead */
  probeTempF: number | null;
  lastRssi: number | null;
  lastSnr: number | null;
  lastSeenAt: string | null;
}

export interface UnitDetail {
  id: string;
  type: UnitType;
  name: string;
  model: string | null;
  serial: string | null;
  year: number | null;
  refrigerant: string | null;
  /** The parts, for an AC: as written on the part, so a technician can buy the right one */
  belts: string | null;
  capacitor: string | null;
  filter: string | null;
  passportUpdatedAt: string | null;
  passportUpdatedBy: { name: string | null; email: string } | null;
  /** The normal band — shown in the table and painted green on the chart */
  rangeMinF: number;
  rangeMaxF: number;
  /** Where an alert opens, when it differs from the normal band */
  alertMinF: number | null;
  alertMaxF: number | null;
  /** An AC duct probe's own band; it never decides the unit's status */
  probeMinF: number | null;
  probeMaxF: number | null;
  status: UnitStatus;
  /** Which way the temperature has been going, from the readings — not from the range */
  trend: Trend;
  lastReading: LastReading | null;
  activeAlert: ActiveAlert | null;
  sensor: SensorInfo | null;
}

export interface GatewayInfo {
  id: string;
  ttnGatewayId: string;
  eui: string | null;
  lastSeenAt: string | null;
}

export interface LocationDetail {
  id: string;
  name: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  lat: number;
  lng: number;
  timezone: string;
  status: LocationStatus;
  gateways: GatewayInfo[];
  units: UnitDetail[];
}

export type ChartRange = "12h" | "1d" | "1w" | "1m";

export const CHART_RANGES: { key: ChartRange; label: string }[] = [
  { key: "12h", label: "12H" },
  { key: "1d", label: "1D" },
  { key: "1w", label: "1W" },
  { key: "1m", label: "1M" },
];

export interface ReadingPoint {
  t: string;
  /** What the unit is judged by: the probe for cold storage, the room for an AC */
  tempF: number;
  /** The duct probe, on AC units only */
  probeTempF?: number;
  min?: number;
  max?: number;
  n?: number;
}

/** A preset that ends now, or two chosen instants (ISO, UTC) a year apart at most */
export type ReadingsQuery = { range: ChartRange } | { from: string; to: string };

export interface ReadingsResponse {
  unitId: string;
  type: UnitType;
  range: ChartRange | "custom";
  /** The window actually served, as instants; a custom one is cut at now */
  from: string;
  to: string;
  /** True for a preset: it ends now and should pick up new readings as they arrive */
  live: boolean;
  bucketMinutes: number | null;
  /** The restaurant's zone — what the axis and the picker speak */
  timeZone: string;
  /** How often the sensor is expected to report, for breaking the line at an outage */
  intervalSec: number;
  /** The air outside the restaurant over the same window — AC units only */
  weather?: { t: string; tempF: number }[];
  rangeMinF: number;
  rangeMaxF: number;
  alertMinF: number | null;
  alertMaxF: number | null;
  probeMinF: number | null;
  probeMaxF: number | null;
  points: ReadingPoint[];
}

/* ------------------------------------------------------------------ */
/* Fetching                                                            */
/* ------------------------------------------------------------------ */

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, { credentials: "same-origin", cache: "no-store", signal });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(body.message ?? `Request failed (${res.status})`, res.status);
  }
  return (await res.json()) as T;
}

export interface UnitPatch {
  rangeMinF: number;
  rangeMaxF: number;
  alertMinF?: number | null;
  alertMaxF?: number | null;
  probeMinF?: number | null;
  probeMaxF?: number | null;
  refrigerant?: string | null;
  year?: number | null;
}

async function patch<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "PATCH",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(data.message ?? `Request failed (${res.status})`, res.status);
  }
  return (await res.json()) as T;
}

export const api = {
  locations: (signal?: AbortSignal) => get<LocationsResponse>("/api/locations", signal),
  location: (id: string, signal?: AbortSignal) => get<LocationDetail>(`/api/locations/${id}`, signal),
  readings: (unitId: string, q: ReadingsQuery, signal?: AbortSignal) =>
    get<ReadingsResponse>(`/api/units/${unitId}/readings?${new URLSearchParams(q).toString()}`, signal),
  updateUnit: (unitId: string, body: UnitPatch) =>
    patch<{ rangeMinF: number; rangeMaxF: number; refrigerant: string | null; year: number | null }>(
      `/api/units/${unitId}`,
      body,
    ),
  /** The nameplate and the parts; any role may, the technician first of all */
  updatePassport: (unitId: string, body: PassportPatch) => patch<Passport>(`/api/units/${unitId}/passport`, body),
};

export interface PassportPatch {
  model?: string | null;
  serial?: string | null;
  year?: number | null;
  refrigerant?: string | null;
  belts?: string | null;
  capacitor?: string | null;
  filter?: string | null;
}

export interface Passport extends Required<PassportPatch> {
  updatedAt: string | null;
  updatedBy: { id: string; name: string | null; email: string } | null;
}

/* ------------------------------------------------------------------ */
/* Presentation helpers                                                */
/* ------------------------------------------------------------------ */

export const UNIT_TYPE_LABEL: Record<UnitType, string> = {
  freezer: "Freezer",
  walk_in_freezer: "Walk-in Freezer",
  walk_in_cooler: "Walk-in Cooler",
  ac: "AC Unit",
};

export const UNIT_IMAGE: Record<UnitType, string> = {
  freezer: "/units/freezer.svg",
  walk_in_freezer: "/units/walk-in-freezer.svg",
  walk_in_cooler: "/units/walk-in-cooler.svg",
  ac: "/units/ac.svg",
};

export const STATUS_LABEL: Record<UnitStatus, string> = {
  normal: "Normal",
  alert: "Alert",
  offline: "Offline",
};

export function shortAddress(l: { city: string; state: string }): string {
  return `${l.city}, ${l.state}`;
}

export function fullAddress(l: { address: string; city: string; state: string; zip: string }): string {
  return `${l.address}, ${l.city}, ${l.state} ${l.zip}`;
}

export function formatRange(u: { rangeMinF: number; rangeMaxF: number }): string {
  return `${u.rangeMinF}°F to ${u.rangeMaxF}°F`;
}

export function formatTemp(tempF: number): string {
  return `${Math.round(tempF)}°F`;
}

/**
 * `unjudged` is an air conditioner's room temperature: a real number that decides nothing, so
 * it is shown without a verdict painted on it. See tempReadout.
 */
export type TempLevel = "normal" | "warning" | "critical" | "unjudged";

export interface TempReadout {
  level: TempLevel;
  /** Why it is not normal, when there is something worth saying */
  note: string | null;
}

/**
 * How a reading should read on screen, in the client's own three levels.
 *
 * The bands already on the unit do the work: inside the normal band is Normal, past the alarm
 * threshold is Critical, and the gap between them is Warning — a freezer in defrost or an AC
 * that just cycled off, worth noticing and not worth waking anyone for.
 *
 * Judged on the *rounded* number, because that is the number beside it: 67.6 °F shows as "68"
 * and colouring it red under a 68–80 range makes the screen argue with itself.
 *
 * An air conditioner is the exception, and deliberately so. It is no longer judged by the room
 * at all but by the drop across its duct (src/lib/alerts/cooling.ts), so a room over the band
 * is not a fault: on a 100 °F afternoon a healthy unit cannot hold 80 °F in a kitchen. Painting
 * that number red would put a warning on the card with no alert behind it, and somebody would
 * ring about it. The number stays — the client asked for the room, not the difference — and it
 * reads as plain text. Sanjar, 14 Oct 2026.
 */
export function tempReadout(
  tempF: number,
  u: {
    type?: UnitType;
    rangeMinF: number;
    rangeMaxF: number;
    alertMinF?: number | null;
    alertMaxF?: number | null;
  },
): TempReadout {
  if (u.type === "ac") return { level: "unjudged", note: null };

  const t = Math.round(tempF);
  const alertLo = u.alertMinF ?? u.rangeMinF;
  const alertHi = u.alertMaxF ?? u.rangeMaxF;

  // A freezer cannot be too cold — colder only keeps things better, which is why the client's
  // rule for one reads "up to 10 °F Normal" with no floor. Everything else here can: a cooler
  // freezes its produce, a dining room gets uncomfortable.
  const coldSideMatters = u.type !== "freezer" && u.type !== "walk_in_freezer";

  if (coldSideMatters) {
    if (t < alertLo) {
      return { level: "critical", note: u.type === "walk_in_cooler" ? "Freeze risk" : "Below normal" };
    }
    if (t < u.rangeMinF) return { level: "warning", note: "Below normal range" };
  }
  if (t > alertHi) return { level: "critical", note: "Above normal" };
  if (t > u.rangeMaxF) return { level: "warning", note: "Above normal range" };
  return { level: "normal", note: null };
}

/** Text colour for a level. Normal is green, as the client asked — not merely "not red". */
export const TEMP_LEVEL_CLASS: Record<TempLevel, string> = {
  normal: "text-ok",
  warning: "text-warn",
  critical: "text-alert",
  unjudged: "text-ink",
};

/** The two levels that mean something is wrong. `unjudged` is not one of them, and nor is normal. */
export function isTroubleLevel(level: TempLevel): boolean {
  return level === "warning" || level === "critical";
}

/** Convenience for the places that only care whether the number has left the normal band. */
export function isOutOfRange(
  tempF: number,
  u: { rangeMinF: number; rangeMaxF: number; alertMinF?: number | null; alertMaxF?: number | null },
): boolean {
  return isTroubleLevel(tempReadout(tempF, u).level);
}

/** "2h 45m", or "dd:hh:mm" once it exceeds a day. */
export function formatDuration(sinceIso: string, now: number = Date.now()): string {
  const totalMin = Math.max(0, Math.floor((now - new Date(sinceIso).getTime()) / 60_000));
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  if (days > 0) return `${p(days)}:${p(hours)}:${p(mins)}`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

/** Time of a reading, rendered in the location's timezone. */
export function formatLocalTime(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleString("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** How stale a reading is, e.g. "4 min ago". */
export function formatAge(iso: string, now: number = Date.now()): string {
  const min = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.floor(h / 24)} d ago`;
}
