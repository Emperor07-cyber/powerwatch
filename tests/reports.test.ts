import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * End-to-end cover for report handling against a real server process and a
 * throwaway database, so merging, caps and the stale sweep are exercised through
 * the same HTTP surface the app uses.
 */

const dataDir = mkdtempSync(join(tmpdir(), "powerwatch-test-"));
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
let proc: ReturnType<typeof Bun.spawn> | null = null;

async function waitForReady(): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await Bun.sleep(150);
  }
  throw new Error("PowerWatch test server did not become ready");
}

async function postReport(body: Record<string, unknown>) {
  const res = await fetch(`${base}/api/reports`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}

async function bootstrap(): Promise<any> {
  return (await fetch(`${base}/api/bootstrap`)).json();
}

async function reliability(communityId: string): Promise<any> {
  return (await fetch(`${base}/api/reliability?days=90&community=${communityId}`)).json();
}

/** Normalise state so a test starts with no open outage in its community. */
async function clearOpen(communityId: string): Promise<void> {
  const boot = await bootstrap();
  for (const open of boot.active) {
    if (open.communityId === communityId) {
      await postReport({ communityId, kind: "restoration", zone: open.zone ?? undefined });
    }
  }
}

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

beforeAll(async () => {
  proc = Bun.spawn([process.execPath, "index.ts"], {
    cwd: join(import.meta.dir, "..", "server"),
    env: {
      ...process.env,
      POWERWATCH_DATA: dataDir,
      POWERWATCH_PORT: String(port),
      POWERWATCH_STALE_HOURS: "12",
      POWERWATCH_REPORT_LIMIT: "200",
      // This suite is about the local file database; never let a configured
      // libSQL endpoint send its throwaway data somewhere real.
      TURSO_DATABASE_URL: "",
      LAYERBASE_DATABASE_URL: "",
      LIBSQL_URL: "",
      POWERWATCH_DATABASE_URL: "",
    },
    stdout: "ignore",
    stderr: "ignore",
  });
  await waitForReady();
}, 30_000);

afterAll(async () => {
  if (!proc) return;
  proc.kill();
  // Wait for the server to release the SQLite file before removing its directory.
  await proc.exited;
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe("report handling", () => {
  test(
    "a report about an already-open, long-running outage folds into it",
    async () => {
      await clearOpen("yaba");

      const first = await postReport({
        communityId: "yaba",
        kind: "outage",
        cause: "equipment",
        affected: 500,
        startedAt: hoursAgo(5),
      });
      expect(first.status).toBe(201);
      expect(first.body.merged).toBe(false);

      const second = await postReport({
        communityId: "yaba",
        kind: "outage",
        cause: "equipment",
        affected: 9000,
      });
      expect(second.status).toBe(200);
      expect(second.body.merged).toBe(true);
      expect(second.body.outage.id).toBe(first.body.outage.id);
      expect(second.body.outage.affected).toBe(500);

      const open = (await bootstrap()).active.filter((o: any) => o.communityId === "yaba");
      expect(open.length).toBe(1);
      expect(Math.abs(open[0].startedMs - Date.parse(hoursAgo(5)))).toBeLessThan(2000);
      expect(open[0].confirms).toBe(1);
    },
    20_000,
  );

  test(
    "street reports open street-scoped outages instead of marking the community out",
    async () => {
      await clearOpen("ketu");

      const alapere = await postReport({
        communityId: "ketu",
        kind: "outage",
        cause: "equipment",
        affected: 300,
        zone: "Alapere",
        startedAt: hoursAgo(2),
      });
      expect(alapere.status).toBe(201);
      expect(alapere.body.outage.zone).toBe("Alapere");

      // A different street is a different interruption, not a confirmation.
      const ojotaRoad = await postReport({
        communityId: "ketu",
        kind: "outage",
        cause: "vegetation",
        affected: 250,
        zone: "Ojota Road",
      });
      expect(ojotaRoad.status).toBe(201);
      expect(ojotaRoad.body.outage.id).not.toBe(alapere.body.outage.id);
      expect(ojotaRoad.body.outage.zone).toBe("Ojota Road");

      // The same street folds in, ignoring case and surrounding spaces.
      const repeat = await postReport({
        communityId: "ketu",
        kind: "outage",
        zone: " alapere ",
        affected: 999,
      });
      expect(repeat.body.merged).toBe(true);
      expect(repeat.body.outage.id).toBe(alapere.body.outage.id);
      expect(repeat.body.outage.affected).toBe(300);

      // With two open outages and no zone, a restoration is refused rather than
      // closing the wrong one.
      const ambiguous = await postReport({ communityId: "ketu", kind: "restoration" });
      expect(ambiguous.status).toBe(409);

      const restored = await postReport({
        communityId: "ketu",
        kind: "restoration",
        zone: "Alapere",
      });
      expect(restored.status).toBe(201);
      expect(restored.body.outage.id).toBe(alapere.body.outage.id);

      const stillOpen = (await bootstrap()).active.filter((o: any) => o.communityId === "ketu");
      expect(stillOpen.map((o: any) => o.zone)).toEqual(["Ojota Road"]);
    },
    20_000,
  );

  test(
    "a whole-community report widens an open street outage and raises its estimate",
    async () => {
      await clearOpen("ikeja-gra");

      const street = await postReport({
        communityId: "ikeja-gra",
        kind: "outage",
        cause: "equipment",
        affected: 400,
        zone: "Allen Avenue",
        startedAt: hoursAgo(1),
      });
      expect(street.status).toBe(201);
      expect(street.body.outage.zone).toBe("Allen Avenue");

      const wide = await postReport({
        communityId: "ikeja-gra",
        kind: "outage",
        cause: "equipment",
        affected: 5000,
        startedAt: hoursAgo(2),
      });

      expect(wide.body.merged).toBe(true);
      expect(wide.body.outage.id).toBe(street.body.outage.id);
      // The record now covers the whole community, so the street count is raised...
      expect(wide.body.outage.zone).toBeNull();
      expect(wide.body.outage.affected).toBeGreaterThan(400);
      // ...but only within the whole-community ceiling (Ikeja GRA serves 14,200).
      expect(wide.body.outage.affected).toBeLessThanOrEqual(Math.round(14_200 * 0.3));
      expect(Math.abs(wide.body.outage.startedMs - Date.parse(hoursAgo(2)))).toBeLessThan(2000);

      // The raise happens once: later reports keep the widened figure.
      const widenedAffected = wide.body.outage.affected;
      const again = await postReport({
        communityId: "ikeja-gra",
        kind: "outage",
        affected: 14_200,
      });
      expect(again.body.merged).toBe(true);
      expect(again.body.outage.affected).toBe(widenedAffected);

      const open = (await bootstrap()).active.filter((o: any) => o.communityId === "ikeja-gra");
      expect(open).toHaveLength(1);
      expect(open[0].zone).toBeNull();
      expect(open[0].affected).toBe(widenedAffected);

      await postReport({ communityId: "ikeja-gra", kind: "restoration" });
    },
    20_000,
  );

  test(
    "widening never reduces a larger street count",
    async () => {
      await clearOpen("gbagada");

      const street = await postReport({
        communityId: "gbagada",
        kind: "outage",
        cause: "equipment",
        affected: 1200,
        zone: "Diya Street",
      });
      expect(street.body.outage.affected).toBe(1200);

      // A blank whole-community report defaults to 8% (1,096), below the street's own count.
      const wide = await postReport({ communityId: "gbagada", kind: "outage" });

      expect(wide.body.merged).toBe(true);
      expect(wide.body.outage.zone).toBeNull();
      expect(wide.body.outage.affected).toBe(1200);

      await postReport({ communityId: "gbagada", kind: "restoration" });
    },
    20_000,
  );

  test(
    "widening folds the community's other open street outages into one record",
    async () => {
      await clearOpen("ketu");

      const alapere = await postReport({
        communityId: "ketu",
        kind: "outage",
        cause: "equipment",
        affected: 300,
        zone: "Alapere",
        startedAt: hoursAgo(3),
      });
      const ojotaRoad = await postReport({
        communityId: "ketu",
        kind: "outage",
        cause: "equipment",
        affected: 250,
        zone: "Ojota Road",
        startedAt: hoursAgo(2),
      });
      const feeder = await postReport({
        communityId: "ketu",
        kind: "outage",
        cause: "equipment",
        affected: 200,
        zone: "Ikorodu Road feeder",
        startedAt: hoursAgo(1),
      });
      expect(alapere.status).toBe(201);
      expect(ojotaRoad.status).toBe(201);
      expect(feeder.status).toBe(201);

      // A neighbour confirmed one street, so folding should carry that over.
      const confirm = await fetch(`${base}/api/outages/${ojotaRoad.body.outage.id}/confirm`, {
        method: "POST",
      });
      expect(confirm.status).toBe(200);

      const wide = await postReport({ communityId: "ketu", kind: "outage", cause: "unknown" });
      expect(wide.status).toBe(200);
      expect(wide.body.merged).toBe(true);
      // The newest street record survives and now covers the community.
      expect(wide.body.outage.id).toBe(feeder.body.outage.id);
      expect(wide.body.outage.zone).toBeNull();
      // Confirmations are carried over; the earliest street start wins.
      expect(wide.body.outage.confirms).toBe(2);
      expect(Math.abs(wide.body.outage.startedMs - Date.parse(hoursAgo(3)))).toBeLessThan(2000);

      const open = (await bootstrap()).active.filter((o: any) => o.communityId === "ketu");
      expect(open).toHaveLength(1);
      expect(open[0].id).toBe(feeder.body.outage.id);

      // The folded duplicates are gone from the export too.
      const csv = await (await fetch(`${base}/api/outages.csv?days=90&community=ketu`)).text();
      expect(csv).not.toContain(`\n${alapere.body.outage.id},`);
      expect(csv).not.toContain(`\n${ojotaRoad.body.outage.id},`);
      expect(csv).toContain(`\n${feeder.body.outage.id},`);

      await postReport({ communityId: "ketu", kind: "restoration" });
    },
    20_000,
  );

  test(
    "a single report cannot claim the whole community",
    async () => {
      await clearOpen("apapa");

      const created = await postReport({
        communityId: "apapa",
        kind: "outage",
        cause: "weather",
        affected: 9_999_999,
      });

      expect(created.status).toBe(201);
      expect(created.body.outage.affected).toBeGreaterThan(0);
      // Apapa serves 10,200 customers; no single report may claim more than 30%.
      expect(created.body.outage.affected).toBeLessThanOrEqual(Math.round(10_200 * 0.3));
    },
    20_000,
  );

  test(
    "sweeps outages left open past the threshold and keeps them out of reliability",
    async () => {
      await clearOpen("ojota");
      await clearOpen("gbagada");

      const before = await reliability("ojota");
      const stale = await postReport({
        communityId: "ojota",
        kind: "outage",
        cause: "unknown",
        affected: 300,
        startedAt: hoursAgo(13),
      });
      expect(stale.status).toBe(201);

      const recent = await postReport({
        communityId: "gbagada",
        kind: "outage",
        cause: "unknown",
        affected: 200,
      });
      expect(recent.status).toBe(201);

      const sweep = await fetch(`${base}/api/outages/sweep`, { method: "POST" });
      const swept = (await sweep.json()) as any;
      expect(sweep.status).toBe(200);
      expect(swept.closed).toBeGreaterThanOrEqual(1);
      expect(swept.staleHours).toBe(12);

      const boot = await bootstrap();
      expect(boot.active.some((o: any) => o.communityId === "ojota")).toBe(false);
      // A fresh outage is untouched by the sweep.
      expect(boot.active.some((o: any) => o.communityId === "gbagada")).toBe(true);
      expect(boot.stats.staleCandidates).toBe(0);

      // The stale row leaves the reliability sample but stays in the export.
      const after = await reliability("ojota");
      expect(after.totalOutages).toBe(before.totalOutages);

      const csv = await (await fetch(`${base}/api/outages.csv?days=90&community=ojota`)).text();
      const row = csv.split("\n").find((line) => line.startsWith(`${stale.body.outage.id},`));
      expect(row).toBeDefined();
      expect(row?.endsWith(",stale")).toBe(true);
    },
    20_000,
  );
});
