export type Cause =
  | "weather"
  | "equipment"
  | "vegetation"
  | "wildlife"
  | "overload"
  | "planned"
  | "unknown";

export type Grade = "A" | "B" | "C" | "D" | "F";

export interface Community {
  id: string;
  name: string;
  region: string;
  lat: number;
  lng: number;
  customers: number;
  utility: string;
}

export interface CommunityLive extends Community {
  active: boolean;
  outageCount365: number;
  lastRestoredMs: number | null;
}

export interface CommunityScore extends Community {
  ongoing: number;
  outageCount: number;
  customerInterruptions: number;
  customerMinutes: number;
  saifi: number;
  saidi: number;
  caidi: number;
  asai: number;
  longestMin: number;
  lastOutageMs: number | null;
  grade: Grade;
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
  closedStale: boolean;
  durationMin: number;
  community: Community | null;
}

export interface ActivityItem {
  id: number;
  kind: "reported" | "restored";
  at: number;
  cause: Cause;
  affected: number;
  confirms: number;
  community: Community | null;
  durationMin: number;
}

export interface Bootstrap {
  now: number;
  zones: string[];
  communities: CommunityLive[];
  active: Outage[];
  activity: ActivityItem[];
  stats: {
    communities: number;
    customers: number;
    activeOutages: number;
    customersAffected: number;
    restored24h: number;
    avgRestore30d: number;
    outages30d: number;
    openCommunities: number;
    staleCandidates: number;
    staleHours: number;
  };
}

export interface Overall {
  customers: number;
  outageCount: number;
  customerInterruptions: number;
  customerMinutes: number;
  saifi: number;
  saidi: number;
  caidi: number;
  asai: number;
  longestMin: number;
  grade: Grade;
}

export interface MonthPoint {
  key: string;
  label: string;
  outages: number;
  saidi: number;
  avgDuration: number;
}

export interface Reliability {
  now: number;
  days: number;
  from: number;
  community: Community | null;
  communities: CommunityScore[];
  overall: Overall;
  series: MonthPoint[];
  notable: Outage[];
  totalOutages: number;
}

export interface PatternsResponse {
  now: number;
  days: number;
  community: Community | null;
  patterns: {
    total: number;
    medianDuration: number;
    avgDuration: number;
    hourCounts: number[];
    weekdayCounts: number[];
    hourMatrix: number[][];
    causes: { cause: Cause; label: string; count: number; share: number; avgDuration: number }[];
    durations: { label: string; count: number }[];
    monthly: MonthPoint[];
    worstDay: { date: string; count: number } | null;
  };
  reliability: {
    id: string;
    name: string;
    saidi: number;
    saifi: number;
    outageCount: number;
    grade: Grade;
    ongoing: number;
  }[];
}

export interface LiveEvent {
  kind: "new" | "restored" | "confirmed";
  outage: Outage;
  at: number;
}
