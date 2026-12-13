import { afterAll, beforeAll, describe, expect, test } from "bun:test";

/**
 * The data layer talks to a libSQL server over HTTP in production. A local file
 * cannot prove that path works, so this suite runs the real queries against a live
 * endpoint (`sqld` or Turso) and is skipped when none is configured:
 *
 *   sqld --http-listen-addr 127.0.0.1:8081 --db-path /tmp/powerwatch-sqld
 *   TURSO_DATABASE_URL=http://127.0.0.1:8081 bun test tests/libsql.test.ts
 *
 * It only ever writes rows it names itself and removes them again, so pointing it
 * at a development database is safe.
 */

const ENDPOINT =
  process.env.TURSO_DATABASE_URL ??
  process.env.LAYERBASE_DATABASE_URL ??
  process.env.LIBSQL_URL ??
  process.env.POWERWATCH_DATABASE_URL;
const suite = ENDPOINT ? describe : describe.skip;

const COMMUNITY = "itest-libsql";
const ZONE = "LibSQL Test Street";
const minutesAgo = (m: number) => Date.now() - m * 60_000;

const outages = {
  communityId: COMMUNITY,
  cause: "equipment" as const,
  affected: 120,
  reporter: "libSQL integration test",
  notes: null,
  createdMs: Date.now(),
};

type Db = typeof import("../server/db");
let db: Db;

/** Each test starts from a clean slate, so one failure cannot cascade. */
async function clearOpen(): Promise<void> {
  for (const open of await db.listOpenOutages(COMMUNITY)) {
    await db.restoreOutage(open.id, Date.now());
  }
}

suite(`libSQL data layer over HTTP (${ENDPOINT ?? "not configured"})`, () => {
  beforeAll(async () => {
    db = await import("../server/db");
    expect(db.remoteDatabase).toBe(true);
    await db.initDb();
    await db.seed();
    // A community of its own keeps the test's rows away from the demo picture.
    await db.db.run(
      `INSERT OR IGNORE INTO communities (id, name, region, lat, lng, customers, utility)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [COMMUNITY, "libSQL test", "Test", 6.5, 3.35, 5000, "EKEDC"],
    );
  }, 120_000);

  afterAll(async () => {
    if (!db) return;
    await db.db.run("DELETE FROM outages WHERE community_id = ?", [COMMUNITY]);
    await db.db.run("DELETE FROM communities WHERE id = ?", [COMMUNITY]);
  }, 60_000);

  test(
    "the local schema and seed run over the wire and seeding twice changes nothing",
    async () => {
      const communities = await db.listCommunities();
      expect(communities.map((c) => c.id)).toContain("ikorodu");
      expect(communities.map((c) => c.id)).toContain(COMMUNITY);
      expect(communities).toHaveLength(26); // 25 seeded + this suite's own

      const before = await db.countOutages();
      expect(before).toBeGreaterThan(100);

      await db.seed();
      expect(await db.countOutages()).toBe(before);
      expect(await db.listCommunities()).toHaveLength(26);
    },
    120_000,
  );

  test(
    "insert, confirm, widen and restore round-trip through RETURNING",
    async () => {
      await clearOpen();
      const created = await db.insertOutage({
        ...outages,
        communityId: COMMUNITY,
        zone: ZONE,
        startedMs: minutesAgo(40),
      });
      expect(created.id).toBeGreaterThan(0);
      expect(created.zone).toBe(ZONE);
      expect(created.confirms).toBe(0);
      expect(created.restoredMs).toBeNull();

      const opened = await db.listOpenOutages(COMMUNITY);
      expect(opened.map((o) => o.id)).toEqual([created.id]);
      expect(await db.listZones()).toContain(ZONE);

      const confirmed = await db.confirmOutage(created.id, {
        startedMs: minutesAgo(55),
        widenTo: 1800,
      });
      expect(confirmed).not.toBeNull();
      expect(confirmed!.confirms).toBe(1);
      expect(confirmed!.zone).toBeNull();
      expect(confirmed!.affected).toBe(1800);
      expect(confirmed!.startedMs).toBeLessThanOrEqual(created.startedMs);

      // A later, ordinary report only confirms: the estimate does not creep upwards.
      const again = await db.confirmOutage(created.id, {});
      expect(again!.affected).toBe(1800);
      expect(again!.confirms).toBe(2);

      const ongoing = await db.getOngoing(COMMUNITY);
      expect(ongoing?.id).toBe(created.id);

      const restored = await db.restoreOutage(created.id, Date.now());
      expect(restored?.restoredMs).toBeGreaterThan(0);
      expect(await db.listOpenOutages(COMMUNITY)).toHaveLength(0);
    },
    120_000,
  );

  test(
    "folding open outages is one atomic batch and keeps confirmations and the earliest start",
    async () => {
      await clearOpen();
      const oldest = await db.insertOutage({
        ...outages,
        communityId: COMMUNITY,
        zone: "Fold A",
        startedMs: minutesAgo(90),
      });
      const middle = await db.insertOutage({
        ...outages,
        communityId: COMMUNITY,
        zone: "Fold B",
        startedMs: minutesAgo(60),
      });
      const newest = await db.insertOutage({
        ...outages,
        communityId: COMMUNITY,
        zone: "Fold C",
        startedMs: minutesAgo(20),
      });
      await db.confirmOutage(middle.id, {});
      await db.confirmOutage(middle.id, {});

      const merged = await db.foldOpenOutages(COMMUNITY, newest.id);
      expect(merged).not.toBeNull();
      expect(merged!.id).toBe(newest.id);
      expect(merged!.confirms).toBe(2);
      expect(merged!.startedMs).toBe(oldest.startedMs);

      const open = await db.listOpenOutages(COMMUNITY);
      expect(open).toHaveLength(1);
      expect(open[0].id).toBe(newest.id);

      // Nothing left to fold once one record remains.
      expect(await db.foldOpenOutages(COMMUNITY, newest.id)).toBeNull();
      await db.restoreOutage(newest.id, Date.now());
    },
    120_000,
  );

  test(
    "the stale sweep counts and closes old open outages",
    async () => {
      await clearOpen();
      const stale = await db.insertOutage({
        ...outages,
        communityId: COMMUNITY,
        zone: null,
        startedMs: minutesAgo(60 * 30),
      });
      const cutoff = minutesAgo(60 * 12);
      expect(await db.countStaleCandidates(cutoff)).toBe(1);

      const closed = await db.closeStaleOutages(cutoff);
      expect(closed.map((o) => o.id)).toEqual([stale.id]);
      expect(closed[0].closedStale).toBe(true);
      expect(await db.countStaleCandidates(cutoff)).toBe(0);
      expect(await db.listOpenOutages(COMMUNITY)).toHaveLength(0);

      // It stays in the record, only flagged.
      const all = await db.listAllOutages();
      expect(all.find((o) => o.id === stale.id)?.closedStale).toBe(true);
      await db.db.run("DELETE FROM outages WHERE id = ?", [stale.id]);
    },
    120_000,
  );
});
