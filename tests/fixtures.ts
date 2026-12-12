import type { Community, Outage } from "../server/types";

export const MIN = 60_000;
export const DAY = 86_400_000;

export function community(over: Partial<Community> = {}): Community {
  return {
    id: "c1",
    name: "Testville",
    region: "Eti-Osa",
    lat: 6.45,
    lng: 3.42,
    customers: 1000,
    utility: "EKEDC",
    ...over,
  };
}

export function outage(over: Partial<Outage> = {}): Outage {
  return {
    id: 1,
    communityId: "c1",
    zone: null,
    startedMs: 0,
    restoredMs: null,
    cause: "weather",
    affected: 100,
    reporter: null,
    notes: null,
    confirms: 0,
    createdMs: 0,
    closedStale: false,
    ...over,
  };
}
