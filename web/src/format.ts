export function nf(value: number, digits = 0): string {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function compact(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`;
  return nf(Math.round(value));
}

export function duration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h < 24) return rem ? `${h}h ${rem}m` : `${h}h`;
  const d = Math.floor(h / 24);
  const hrem = h % 24;
  return hrem ? `${d}d ${hrem}h` : `${d}d`;
}

export function relTime(ms: number, now = Date.now()): string {
  const diff = Math.max(0, now - ms);
  const min = Math.floor(diff / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(ms).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "Africa/Lagos",
  });
}

export function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Africa/Lagos",
  });
}

export function dateStamp(ms: number): string {
  return new Date(ms).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "Africa/Lagos",
  });
}

/** Lagos (WAT, UTC+1, no DST) wall-clock value for a datetime-local input. */
export function toWATInput(ms: number): string {
  return new Date(ms + 3_600_000).toISOString().slice(0, 16);
}

/** Read a datetime-local value as Lagos wall-clock time, not the device's zone. */
export function fromWATInput(value: string): number {
  const withSeconds = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? `${value}:00` : value;
  return Date.parse(`${withSeconds}+01:00`);
}

export const CAUSE_LABELS: Record<string, string> = {
  weather: "Severe weather",
  equipment: "Equipment failure",
  vegetation: "Vegetation contact",
  wildlife: "Wildlife contact",
  overload: "Load shedding",
  planned: "Planned maintenance",
  unknown: "Unknown",
};

export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export const PERIOD_OPTIONS = [
  { value: 30, label: "30d" },
  { value: 90, label: "90d" },
  { value: 365, label: "12m" },
];

export function gradeTone(grade: string): string {
  switch (grade) {
    case "A":
      return "good";
    case "B":
      return "ok";
    case "C":
      return "warn";
    case "D":
      return "bad";
    default:
      return "critical";
  }
}
