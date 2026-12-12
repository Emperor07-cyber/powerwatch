export type Cause =
  | "weather"
  | "equipment"
  | "vegetation"
  | "wildlife"
  | "overload"
  | "planned"
  | "unknown";

export const CAUSES: Cause[] = [
  "weather",
  "equipment",
  "vegetation",
  "wildlife",
  "overload",
  "planned",
  "unknown",
];

export const CAUSE_LABELS: Record<Cause, string> = {
  weather: "Severe weather",
  equipment: "Equipment failure",
  vegetation: "Vegetation contact",
  wildlife: "Wildlife contact",
  overload: "Load shedding",
  planned: "Planned maintenance",
  unknown: "Unknown",
};

export interface Community {
  id: string;
  name: string;
  region: string;
  lat: number;
  lng: number;
  customers: number;
  utility: string;
}

export interface Outage {
  id: number;
  communityId: string;
  /** Street, estate or feeder name; null when the whole community is affected. */
  zone: string | null;
  startedMs: number;
  restoredMs: number | null;
  cause: Cause;
  affected: number;
  reporter: string | null;
  notes: string | null;
  confirms: number;
  createdMs: number;
  /** Closed automatically because no restoration was reported in time. */
  closedStale: boolean;
}

