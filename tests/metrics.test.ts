import { describe, expect, test } from "bun:test";
import {
  affectedCeiling,
  buildPatterns,
  computeOverall,
  estimateAffected,
  monthSeries,
  scoreCommunities,
} from "../server/metrics";
import { DAY, MIN, community, outage } from "./fixtures";

const NOW = Date.UTC(2026, 11, 20, 12, 0, 0);

describe("SAIDI/SAIFI with ongoing outages", () => {
  test("counts an open outage up to the reporting moment", () => {
    const c = community();
    const open = outage({ startedMs: NOW - 120 * MIN, affected: 100 });
    const restored = outage({
      id: 2,
      startedMs: NOW - 180 * MIN,
      restoredMs: NOW - 120 * MIN,
      affected: 50,
    });

    const r = computeOverall([c], [open, restored], NOW - 30 * DAY, NOW);

    expect(r.customerInterruptions).toBe(150);
    expect(r.saifi).toBeCloseTo(0.15, 10);
    expect(r.customerMinutes).toBe(15_000);
    expect(r.saidi).toBeCloseTo(15, 10);
    expect(r.caidi).toBeCloseTo(100, 6);
    expect(r.longestMin).toBe(120);
    expect(r.asai).toBeCloseTo(100 * (1 - 15 / (30 * 24 * 60)), 8);
  });

  test("an outage that has only just started adds no lost minutes", () => {
    const c = community();
    const justNow = outage({ startedMs: NOW, affected: 500 });

    const r = computeOverall([c], [justNow], NOW - 30 * DAY, NOW);

    expect(r.outageCount).toBe(1);
    expect(r.customerInterruptions).toBe(500);
    expect(r.saidi).toBe(0);
    expect(r.longestMin).toBe(0);
    expect(r.asai).toBe(100);
  });

  test("a long-running open outage keeps accruing duration", () => {
    const c = community({ customers: 2000 });
    const gap = outage({ startedMs: NOW - 6 * 60 * MIN, affected: 500 });

    const r = computeOverall([c], [gap], NOW - 30 * DAY, NOW);

    expect(r.longestMin).toBe(360);
    expect(r.customerMinutes).toBe(500 * 360);
    expect(r.saidi).toBeCloseTo((500 * 360) / 2000, 10);
  });
});

describe("community scoring", () => {
  test("grades SAIDI at the documented boundaries", () => {
    const gradeFor = (minutes: number) => {
      const c = community({ customers: 1000 });
      const o = outage({ startedMs: NOW - minutes * MIN, restoredMs: NOW, affected: 1000 });
      return scoreCommunities([c], [o], NOW - 90 * DAY, NOW)[0].grade;
    };

    expect(gradeFor(119)).toBe("A");
    expect(gradeFor(120)).toBe("B");
    expect(gradeFor(240)).toBe("C");
    expect(gradeFor(400)).toBe("D");
    expect(gradeFor(600)).toBe("F");
  });

  test("ranks the worst SAIDI first", () => {
    const better = community({ id: "a", name: "Alpha" });
    const worse = community({ id: "b", name: "Beta" });
    const scores = scoreCommunities(
      [better, worse],
      [
        outage({ communityId: "a", startedMs: NOW - 60 * MIN, restoredMs: NOW, affected: 100 }),
        outage({ communityId: "b", id: 2, startedMs: NOW - 300 * MIN, restoredMs: NOW, affected: 100 }),
      ],
      NOW - 90 * DAY,
      NOW,
    );

    expect(scores.map((s) => s.id)).toEqual(["b", "a"]);
    expect(scores[0].saidi).toBeGreaterThan(scores[1].saidi);
  });

  test("ignores outages that started before the reporting window", () => {
    const c = community();
    const old = outage({ startedMs: NOW - 200 * DAY, restoredMs: NOW - 199 * DAY });

    const [score] = scoreCommunities([c], [old], NOW - 90 * DAY, NOW);

    expect(score.outageCount).toBe(0);
    expect(score.saidi).toBe(0);
    expect(score.lastOutageMs).toBeNull();
    expect(score.grade).toBe("A");
  });
});

describe("affected-customer caps", () => {
  test("defaults to 8% when no estimate is given", () => {
    expect(estimateAffected(10_000, [], 0)).toBe(800);
  });

  test("a single report cannot claim the whole community", () => {
    expect(estimateAffected(10_000, [], 9_999_999)).toBe(3000);
  });

  test("never drops below 25 customers", () => {
    expect(estimateAffected(10_000, [], 5)).toBe(25);
    expect(affectedCeiling(50, [])).toBe(25);
  });

  test("tightens to the community's own historical share", () => {
    const lowShareHistory = Array.from({ length: 6 }, (_, i) =>
      outage({ id: i + 10, affected: 500, restoredMs: 1 }),
    );
    expect(affectedCeiling(10_000, lowShareHistory)).toBe(1000);
    expect(estimateAffected(10_000, lowShareHistory, 9000)).toBe(1000);
  });

  test("ignores unresolved outages when deriving the ceiling", () => {
    const openOnly = [outage({ affected: 9000, restoredMs: null })];
    expect(affectedCeiling(10_000, openOnly)).toBe(3000);
  });

  test("a street report defaults to a small slice and is capped below community level", () => {
    expect(estimateAffected(10_000, [], 0, { defaultShare: 0.02 })).toBe(200);
    expect(estimateAffected(10_000, [], 9_999_999, { maxShare: 0.12 })).toBe(1200);
    expect(affectedCeiling(10_000, [], 0.12)).toBe(1200);
  });
});

describe("Lagos pattern bucketing", () => {
  test("places outage starts in the WAT hour and weekday", () => {
    // 20:30 UTC on Sunday 15 November 2026 is 21:30 WAT.
    const start = Date.UTC(2026, 10, 15, 20, 30);

    const patterns = buildPatterns([outage({ startedMs: start })], NOW, [community()], 3);

    expect(patterns.total).toBe(1);
    expect(patterns.hourCounts[21]).toBe(1);
    expect(patterns.hourCounts[20]).toBe(0);
    expect(patterns.weekdayCounts[0]).toBe(1);
    expect(patterns.hourMatrix[0][21]).toBe(1);
  });

  test("keeps 00:30 WAT on the 1st inside that month", () => {
    // 00:30 WAT on 1 December is 23:30 UTC on 30 November.
    const start = Date.UTC(2026, 10, 30, 23, 30);

    const series = monthSeries(
      [community()],
      [outage({ startedMs: start, restoredMs: start + 30 * MIN })],
      3,
      NOW,
    );

    expect(series.map((s) => s.key)).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(series[2].outages).toBe(1);
    expect(series[1].outages).toBe(0);
  });
});
