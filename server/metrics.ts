import type { Community, Cause, Outage } from "./types";
import { CAUSE_LABELS } from "./types";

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

export type Grade = "A" | "B" | "C" | "D" | "F";

const MIN = 60_000;

// Lagos (WAT) is UTC+1 all year — no daylight saving.
export const LAGOS_OFFSET_MS = 3_600_000;

/** No single self-reported figure may claim more than this share of customers. */
const SINGLE_REPORT_MAX_SHARE = 0.3;

/**
 * Upper bound for one outage's customer count, derived from what this community
 * (or street) has actually experienced. One self-reported figure cannot claim an
 * implausible share of the area and inflate SAIDI/SAIFI. `maxShare` is lowered for
 * street/estate reports, where a whole-community claim would be wrong.
 */
export function affectedCeiling(
  customers: number,
  history: Outage[],
  maxShare = SINGLE_REPORT_MAX_SHARE,
): number {
  const shares = history
    .filter((o) => o.restoredMs !== null)
    .map((o) => o.affected / customers)
    .sort((a, b) => a - b);
  const p95 =
    shares.length >= 5
      ? shares[Math.min(shares.length - 1, Math.floor(shares.length * 0.95))]
      : 0.35;
  const share = Math.min(maxShare, Math.max(0.1, p95));
  return Math.max(25, Math.round(customers * share));
}

/**
 * Customer count for a newly reported outage: the first credible report sets the
 * scale, capped by history and by the single-report share. Later reports never
 * raise it, except that a record widened to the whole community takes this same
 * capped estimate once (see the report handler), so no sequence of anonymous
 * repeats can inflate one event's SAIDI contribution.
 */
export function estimateAffected(
  customers: number,
  history: Outage[],
  reported: number,
  { defaultShare = 0.08, maxShare }: { defaultShare?: number; maxShare?: number } = {},
): number {
  const ceiling = affectedCeiling(customers, history, maxShare);
  return Math.min(ceiling, Math.max(25, Math.round(reported || customers * defaultShare)));
}

export function durationMin(o: Outage, now: number): number {
  return Math.max(0, ((o.restoredMs ?? now) - o.startedMs) / MIN);
}

export function gradeFor(saidi: number): Grade {
  if (saidi < 120) return "A";
  if (saidi < 240) return "B";
  if (saidi < 400) return "C";
  if (saidi < 600) return "D";
  return "F";
}

export interface OverallScore {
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

export function computeOverall(
  communities: Community[],
  outages: Outage[],
  fromMs: number,
  toMs: number,
): OverallScore {
  const customers = communities.reduce((s, c) => s + c.customers, 0);
  let ci = 0;
  let cm = 0;
  let longest = 0;
  for (const o of outages) {
    const d = durationMin(o, toMs);
    ci += o.affected;
    cm += o.affected * d;
    longest = Math.max(longest, d);
  }
  const spanMin = Math.max(1, (toMs - fromMs) / MIN);
  const saifi = customers ? ci / customers : 0;
  const saidi = customers ? cm / customers : 0;
  return {
    customers,
    outageCount: outages.length,
    customerInterruptions: Math.round(ci),
    customerMinutes: Math.round(cm),
    saifi,
    saidi,
    caidi: ci ? cm / ci : 0,
    asai: Math.max(0, 100 * (1 - saidi / spanMin)),
    longestMin: longest,
    grade: gradeFor(saidi),
  };
}

export function scoreCommunities(
  communities: Community[],
  outages: Outage[],
  fromMs: number,
  toMs: number,
): CommunityScore[] {
  return communities
    .map((c) => {
      const mine = outages.filter(
        (o) => o.communityId === c.id && o.startedMs >= fromMs && o.startedMs <= toMs,
      );
      let ci = 0;
      let cm = 0;
      let longest = 0;
      let last = 0;
      for (const o of mine) {
        const d = durationMin(o, toMs);
        ci += o.affected;
        cm += o.affected * d;
        longest = Math.max(longest, d);
        last = Math.max(last, o.startedMs);
      }
      const saifi = c.customers ? ci / c.customers : 0;
      const saidi = c.customers ? cm / c.customers : 0;
      return {
        ...c,
        ongoing: mine.filter((o) => o.restoredMs === null).length,
        outageCount: mine.length,
        customerInterruptions: Math.round(ci),
        customerMinutes: Math.round(cm),
        saifi,
        saidi,
        caidi: ci ? cm / ci : 0,
        asai: Math.max(0, 100 * (1 - saidi / Math.max(1, (toMs - fromMs) / MIN))),
        longestMin: longest,
        lastOutageMs: last || null,
        grade: gradeFor(saidi),
      } satisfies CommunityScore;
    })
    .sort((a, b) => b.saidi - a.saidi);
}

export interface MonthPoint {
  key: string;
  label: string;
  outages: number;
  saidi: number;
  avgDuration: number;
}

export function monthSeries(
  communities: Community[],
  outages: Outage[],
  months: number,
  now: number,
): MonthPoint[] {
  const customers = Math.max(1, communities.reduce((s, c) => s + c.customers, 0));
  const out: MonthPoint[] = [];
  const shifted = new Date(now + LAGOS_OFFSET_MS);
  const firstMonth = shifted.getUTCFullYear() * 12 + shifted.getUTCMonth() - (months - 1);
  for (let i = 0; i < months; i++) {
    const totalMonths = firstMonth + i;
    const y = Math.floor(totalMonths / 12);
    const m = totalMonths % 12;
    const from = Date.UTC(y, m, 1) - LAGOS_OFFSET_MS;
    const to = Date.UTC(y, m + 1, 1) - LAGOS_OFFSET_MS;
    const bucket = outages.filter((o) => o.startedMs >= from && o.startedMs < to);
    let cm = 0;
    let total = 0;
    for (const o of bucket) {
      const dur = durationMin(o, now);
      cm += o.affected * dur;
      total += dur;
    }
    out.push({
      key: `${y}-${String(m + 1).padStart(2, "0")}`,
      label: new Date(Date.UTC(y, m, 1)).toLocaleString("en-US", { month: "short", timeZone: "UTC" }),
      outages: bucket.length,
      saidi: cm / customers,
      avgDuration: bucket.length ? total / bucket.length : 0,
    });
  }
  return out;
}

export interface Patterns {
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
}

export function buildPatterns(
  outages: Outage[],
  now: number,
  communities: Community[],
  months = 12,
): Patterns {
  const hourCounts = Array(24).fill(0) as number[];
  const weekdayCounts = Array(7).fill(0) as number[];
  const hourMatrix = Array.from({ length: 7 }, () => Array(24).fill(0) as number[]);
  const byCause = new Map<Cause, { count: number; total: number }>();
  const durations = Array(6).fill(0) as number[];
  const byDay = new Map<string, number>();
  const allDurations: number[] = [];

  for (const o of outages) {
    const local = new Date(o.startedMs + LAGOS_OFFSET_MS);
    const hour = local.getUTCHours();
    const wd = local.getUTCDay();
    hourCounts[hour]++;
    weekdayCounts[wd]++;
    hourMatrix[wd][hour]++;
    const dur = durationMin(o, now);
    allDurations.push(dur);
    const c = byCause.get(o.cause) ?? { count: 0, total: 0 };
    c.count++;
    c.total += dur;
    byCause.set(o.cause, c);
    if (dur < 30) durations[0]++;
    else if (dur < 60) durations[1]++;
    else if (dur < 120) durations[2]++;
    else if (dur < 240) durations[3]++;
    else if (dur < 480) durations[4]++;
    else durations[5]++;
    const dayKey = local.toISOString().slice(0, 10);
    byDay.set(dayKey, (byDay.get(dayKey) ?? 0) + 1);
  }

  const sorted = [...allDurations].sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  const avg = sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : 0;
  const total = outages.length || 1;

  let worstDay: { date: string; count: number } | null = null;
  for (const [date, count] of byDay) {
    if (!worstDay || count > worstDay.count) worstDay = { date, count };
  }

  const causes = [...byCause.entries()]
    .map(([cause, v]) => ({
      cause,
      label: CAUSE_LABELS[cause],
      count: v.count,
      share: v.count / total,
      avgDuration: v.count ? v.total / v.count : 0,
    }))
    .sort((a, b) => b.count - a.count);

  return {
    total: outages.length,
    medianDuration: median,
    avgDuration: avg,
    hourCounts,
    weekdayCounts,
    hourMatrix,
    causes,
    durations: [
      { label: "< 30m", count: durations[0] },
      { label: "30–60m", count: durations[1] },
      { label: "1–2h", count: durations[2] },
      { label: "2–4h", count: durations[3] },
      { label: "4–8h", count: durations[4] },
      { label: "8h+", count: durations[5] },
    ],
    monthly: monthSeries(communities, outages, months, now),
    worstDay,
  };
}
