import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { createClient } from "@libsql/client/web";
import type { Cause, Community, Outage } from "./types";

type Args = (string | number | null)[];
interface Statement {
  sql: string;
  args?: Args;
}
type Row = Record<string, unknown>;

/**
 * The database is reached through this small async surface so the same SQL runs
 * against a local SQLite file in development and a libSQL server (Turso) when
 * deployed, where the filesystem is read-only and instances come and go.
 */
interface SqlClient {
  all<T>(sql: string, args?: Args): Promise<T[]>;
  get<T>(sql: string, args?: Args): Promise<T | null>;
  run(sql: string, args?: Args): Promise<void>;
  /** Run statements atomically; returns the rows of each statement. */
  write(stmts: Statement[]): Promise<Row[][]>;
}

const RETURNS_ROWS = /\breturning\b/i;

function fileClient(file: string): SqlClient {
  const local = new Database(file, { create: true });
  // Bun's binding types are narrower than the values these queries pass (they
  // accept any of ours at runtime), so bind through the compiled statement.
  const bindings = (args: Args) => args as never[];
  const rows = (sql: string, args: Args) => local.query(sql).all(...bindings(args)) as Row[];
  const run = (sql: string, args: Args) => {
    local.query(sql).run(...bindings(args));
  };
  return {
    async all<T>(sql: string, args: Args = []) {
      return rows(sql, args) as T[];
    },
    async get<T>(sql: string, args: Args = []) {
      return (rows(sql, args)[0] as T) ?? null;
    },
    async run(sql: string, args: Args = []) {
      run(sql, args);
    },
    async write(stmts) {
      return local.transaction(() =>
        stmts.map((s) => {
          const args = s.args ?? [];
          return RETURNS_ROWS.test(s.sql) ? rows(s.sql, args) : (run(s.sql, args), []);
        }),
      )();
    },
  };
}

function httpClient(url: string, authToken: string): SqlClient {
  const remote = createClient({ url, authToken });
  return {
    async all<T>(sql: string, args: Args = []) {
      const { rows } = await remote.execute({ sql, args });
      return rows as unknown as T[];
    },
    async get<T>(sql: string, args: Args = []) {
      const { rows } = await remote.execute({ sql, args });
      return (rows[0] as unknown as T) ?? null;
    },
    async run(sql: string, args: Args = []) {
      await remote.execute({ sql, args });
    },
    async write(stmts) {
      const results = await remote.batch(
        stmts.map((s) => ({ sql: s.sql, args: s.args ?? [] })),
        "write",
      );
      return results.map((r) => r.rows as unknown as Row[]);
    },
  };
}

// A local file needs no configuration; a deployed instance needs a database it can
// reach over HTTP. Any libSQL provider works (Turso, Layerbase Cloud, or a
// self-hosted sqld) — the env vars are checked in this order so an existing
// Turso setup keeps working.
const REMOTE_URL =
  process.env.TURSO_DATABASE_URL ??
  process.env.LAYERBASE_DATABASE_URL ??
  process.env.LIBSQL_URL ??
  process.env.POWERWATCH_DATABASE_URL;
const REMOTE_TOKEN =
  process.env.TURSO_AUTH_TOKEN ??
  process.env.LAYERBASE_AUTH_TOKEN ??
  process.env.LIBSQL_AUTH_TOKEN ??
  process.env.POWERWATCH_AUTH_TOKEN ??
  "";
const DATA_DIR = process.env.POWERWATCH_DATA ?? "data";

export const remoteDatabase = Boolean(REMOTE_URL);

export const db: SqlClient = (() => {
  if (REMOTE_URL) return httpClient(REMOTE_URL, REMOTE_TOKEN);
  mkdirSync(DATA_DIR, { recursive: true });
  return fileClient(`${DATA_DIR}/powerwatch.db`);
})();

export async function initDb(): Promise<void> {
  await db.run(`
    CREATE TABLE IF NOT EXISTS communities (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      region TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      customers INTEGER NOT NULL,
      utility TEXT NOT NULL
    )
  `);
  await db.run(`
    CREATE TABLE IF NOT EXISTS outages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      community_id TEXT NOT NULL REFERENCES communities(id),
      zone TEXT,
      started_ms INTEGER NOT NULL,
      restored_ms INTEGER,
      cause TEXT NOT NULL,
      affected INTEGER NOT NULL,
      reporter TEXT,
      notes TEXT,
      confirms INTEGER NOT NULL DEFAULT 0,
      created_ms INTEGER NOT NULL,
      closed_stale INTEGER NOT NULL DEFAULT 0
    )
  `);
  // Databases created before a column existed are upgraded in place.
  const columns = await db.all<{ name: string }>("PRAGMA table_info(outages)");
  const MIGRATIONS: [column: string, ddl: string][] = [
    ["closed_stale", "INTEGER NOT NULL DEFAULT 0"],
    ["zone", "TEXT"],
  ];
  for (const [column, ddl] of MIGRATIONS) {
    if (!columns.some((c) => c.name === column)) {
      await db.run(`ALTER TABLE outages ADD COLUMN ${column} ${ddl}`);
    }
  }
  await db.run(
    `CREATE INDEX IF NOT EXISTS idx_outages_community ON outages(community_id, started_ms);`,
  );
  await db.run(`CREATE INDEX IF NOT EXISTS idx_outages_started ON outages(started_ms);`);
}

interface CommunityRow {
  id: string;
  name: string;
  region: string;
  lat: number;
  lng: number;
  customers: number;
  utility: string;
}

interface OutageRow {
  id: number;
  community_id: string;
  zone: string | null;
  started_ms: number;
  restored_ms: number | null;
  cause: string;
  affected: number;
  reporter: string | null;
  notes: string | null;
  confirms: number;
  created_ms: number;
  closed_stale: number;
}

export async function listCommunities(): Promise<Community[]> {
  const rows = await db.all<CommunityRow>("SELECT * FROM communities ORDER BY name");
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    region: r.region,
    lat: r.lat,
    lng: r.lng,
    customers: r.customers,
    utility: r.utility,
  }));
}

export async function listOutagesByCommunity(communityId: string): Promise<Outage[]> {
  const rows = await db.all<OutageRow>(
    "SELECT * FROM outages WHERE community_id = ? ORDER BY started_ms DESC",
    [communityId],
  );
  return rows.map(toOutage);
}

export async function listAllOutages(): Promise<Outage[]> {
  const rows = await db.all<OutageRow>("SELECT * FROM outages ORDER BY started_ms DESC");
  return rows.map(toOutage);
}

function toOutage(r: OutageRow): Outage {
  return {
    id: r.id,
    communityId: r.community_id,
    zone: r.zone,
    startedMs: r.started_ms,
    restoredMs: r.restored_ms,
    cause: r.cause as Cause,
    affected: r.affected,
    reporter: r.reporter,
    notes: r.notes,
    confirms: r.confirms,
    createdMs: r.created_ms,
    closedStale: r.closed_stale === 1,
  };
}

/** Outages still open in a community, newest first. Street-scoped ones can be several. */
export async function listOpenOutages(communityId: string): Promise<Outage[]> {
  const rows = await db.all<OutageRow>(
    "SELECT * FROM outages WHERE community_id = ? AND restored_ms IS NULL AND closed_stale = 0 ORDER BY started_ms DESC",
    [communityId],
  );
  return rows.map(toOutage);
}

/**
 * Merge the community's other open outages into one record: one interruption, one
 * row. Their confirmations are carried over and the earliest start wins. The
 * surviving row's customer count already covers the whole community, so counts are
 * not summed. Returns null when there was nothing to fold.
 */
export async function foldOpenOutages(
  communityId: string,
  intoId: number,
): Promise<Outage | null> {
  const open = await listOpenOutages(communityId);
  const others = open.filter((o) => o.id !== intoId);
  if (!others.length) return null;

  const startedMs = Math.min(...open.map((o) => o.startedMs));
  const confirms = others.reduce((sum, o) => sum + o.confirms, 0);

  const results = await db.write([
    ...others.map((o) => ({ sql: "DELETE FROM outages WHERE id = ?", args: [o.id] })),
    {
      sql: `UPDATE outages SET started_ms = ?, confirms = confirms + ?
             WHERE id = ? RETURNING *`,
      args: [startedMs, confirms, intoId],
    },
  ]);
  const row = results.at(-1)?.[0] as OutageRow | undefined;
  return row ? toOutage(row) : null;
}

/**
 * The open outage a report belongs to: same street/estate first, then a
 * whole-community outage (which already covers that street). Without a zone a
 * report describes whatever is open there.
 */
export async function getOngoing(
  communityId: string,
  zone: string | null = null,
): Promise<Outage | null> {
  const open = await listOpenOutages(communityId);
  if (!open.length) return null;
  if (!zone) return open[0];
  const wanted = zone.toLowerCase();
  return (
    open.find((o) => o.zone?.toLowerCase() === wanted) ??
    open.find((o) => o.zone === null) ??
    null
  );
}

/** Streets and feeders reported so far, for the report form's suggestions. */
export async function listZones(): Promise<string[]> {
  const rows = await db.all<{ zone: string }>(
    "SELECT DISTINCT zone FROM outages WHERE zone IS NOT NULL ORDER BY zone",
  );
  return rows.map((r) => r.zone);
}

export async function insertOutage(o: {
  communityId: string;
  zone: string | null;
  startedMs: number;
  cause: Cause;
  affected: number;
  reporter: string | null;
  notes: string | null;
  createdMs: number;
}): Promise<Outage> {
  const row = await db.get<OutageRow>(
    `INSERT INTO outages (community_id, zone, started_ms, restored_ms, cause, affected, reporter, notes, confirms, created_ms)
     VALUES (?, ?, ?, NULL, ?, ?, ?, ?, 0, ?)
     RETURNING *`,
    [o.communityId, o.zone, o.startedMs, o.cause, o.affected, o.reporter, o.notes, o.createdMs],
  );
  return toOutage(row!);
}

export async function restoreOutage(id: number, restoredMs: number): Promise<Outage | null> {
  const row = await db.get<OutageRow>(
    "UPDATE outages SET restored_ms = ? WHERE id = ? RETURNING *",
    [restoredMs, id],
  );
  return row ? toOutage(row) : null;
}

/**
 * Add a confirmation. A report that carries a start time also keeps the earliest
 * one.
 *
 * `widenTo` promotes a street-scoped outage to a whole-community one and raises its
 * customer count to that figure (never lowers it). Clearing the zone is what makes
 * it a one-off: the caller only passes `widenTo` for an outage that is still
 * street-scoped, so every later report is an ordinary confirmation and `affected`
 * cannot creep upwards report by report.
 */
export async function confirmOutage(
  id: number,
  { startedMs, widenTo }: { startedMs?: number; widenTo?: number } = {},
): Promise<Outage | null> {
  const row = await db.get<OutageRow>(
    `UPDATE outages
       SET confirms = confirms + 1,
           started_ms = MIN(started_ms, COALESCE(?, started_ms)),
           zone = CASE WHEN ? IS NULL THEN zone ELSE NULL END,
           affected = MAX(affected, COALESCE(?, 0))
     WHERE id = ?
     RETURNING *`,
    [startedMs ?? null, widenTo ?? null, widenTo ?? null, id],
  );
  return row ? toOutage(row) : null;
}

/** Close outages still open at the cutoff, so they stop counting as live. */
export async function closeStaleOutages(cutoffMs: number): Promise<Outage[]> {
  const rows = await db.all<OutageRow>(
    `UPDATE outages SET closed_stale = 1
      WHERE restored_ms IS NULL AND closed_stale = 0 AND started_ms < ?
      RETURNING *`,
    [cutoffMs],
  );
  return rows.map(toOutage);
}

export async function countStaleCandidates(cutoffMs: number): Promise<number> {
  const row = await db.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM outages WHERE restored_ms IS NULL AND closed_stale = 0 AND started_ms < ?",
    [cutoffMs],
  );
  return row?.n ?? 0;
}

export async function countOutages(): Promise<number> {
  const row = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM outages");
  return row?.n ?? 0;
}

/* ------------------------------------------------------------------ */
/* Deterministic seed: 14 months of plausible outage history           */
/* ------------------------------------------------------------------ */

type SeedCommunity = Community & { intensity: number; zones: string[] };

const SEED_COMMUNITIES: SeedCommunity[] = [
  { id: "surulere", name: "Surulere", region: "Surulere", lat: 6.5005, lng: 3.3489, customers: 22600, utility: "EKEDC", intensity: 1.25, zones: ["Adeniran Ogunsanya", "Bode Thomas", "Ijesha"] },
  { id: "yaba", name: "Yaba", region: "Lagos Mainland", lat: 6.5095, lng: 3.3711, customers: 18400, utility: "EKEDC", intensity: 1.15, zones: ["Herbert Macaulay Way", "Alagomeji", "Abule-Oja"] },
  { id: "mushin", name: "Mushin", region: "Mushin", lat: 6.5277, lng: 3.3489, customers: 26100, utility: "EKEDC", intensity: 1.7, zones: ["Idi-Oro", "Pako", "Ojuwoye"] },
  { id: "apapa", name: "Apapa", region: "Apapa", lat: 6.4489, lng: 3.3596, customers: 10200, utility: "EKEDC", intensity: 1.55, zones: ["Wharf Road", "Marine Beach", "Ijora"] },
  { id: "ikeja-gra", name: "Ikeja GRA", region: "Ikeja", lat: 6.6018, lng: 3.3515, customers: 14200, utility: "Ikeja Electric", intensity: 0.8, zones: ["Oba Akran", "Allen Avenue", "Adeniyi Jones"] },
  { id: "ketu", name: "Ketu", region: "Kosofe", lat: 6.5965, lng: 3.3836, customers: 19800, utility: "Ikeja Electric", intensity: 1.05, zones: ["Alapere", "Ketu-Ojota Link", "Ikorodu Road feeder"] },
  { id: "ojota", name: "Ojota", region: "Kosofe", lat: 6.5780, lng: 3.3800, customers: 12900, utility: "Ikeja Electric", intensity: 1.0, zones: ["Ojota Motor Park", "Kudirat Abiola Way"] },
  { id: "gbagada", name: "Gbagada", region: "Kosofe", lat: 6.5510, lng: 3.3860, customers: 13700, utility: "Ikeja Electric", intensity: 1.1, zones: ["Diya Street", "Ifako Gbagada"] },
  { id: "victoria-island", name: "Victoria Island", region: "Eti-Osa", lat: 6.4281, lng: 3.4219, customers: 9700, utility: "EKEDC", intensity: 0.75, zones: ["Ahmadu Bello Way", "Ozumba Mbadiwe", "Oniru"] },
  { id: "ikoyi", name: "Ikoyi", region: "Eti-Osa", lat: 6.4541, lng: 3.4348, customers: 8300, utility: "EKEDC", intensity: 0.7, zones: ["Awolowo Road", "Bourdillon Road"] },
  { id: "lekki-phase-1", name: "Lekki Phase 1", region: "Eti-Osa", lat: 6.4419, lng: 3.4700, customers: 15600, utility: "EKEDC", intensity: 0.95, zones: ["Admiralty Way", "Fola Osibo", "Lekki Phase 1 Estate"] },
  { id: "ajah", name: "Ajah", region: "Eti-Osa", lat: 6.4667, lng: 3.5667, customers: 11400, utility: "EKEDC", intensity: 1.2, zones: ["Ajah Road", "Badore", "Addo Road"] },
  // The rest of Lagos: one community in every LGA the network did not already cover.
  { id: "ikorodu", name: "Ikorodu", region: "Ikorodu", lat: 6.6194, lng: 3.5105, customers: 21400, utility: "Ikeja Electric", intensity: 1.35, zones: ["Ikorodu Garage", "Ijede", "Owutu", "Ipakodo"] },
  { id: "agege", name: "Agege", region: "Agege", lat: 6.6152, lng: 3.3213, customers: 17800, utility: "Ikeja Electric", intensity: 1.45, zones: ["Dopemu", "Oniwaya", "Ogba-Ijaiye"] },
  { id: "ajegunle", name: "Ajegunle", region: "Ajeromi-Ifelodun", lat: 6.4560, lng: 3.3360, customers: 23400, utility: "EKEDC", intensity: 1.6, zones: ["Boundary Road", "Tolu", "Ijora-Badia"] },
  { id: "alimosho", name: "Alimosho", region: "Alimosho", lat: 6.5833, lng: 3.2833, customers: 32700, utility: "Ikeja Electric", intensity: 1.55, zones: ["Egbeda", "Ikotun", "Idimu"] },
  { id: "festac", name: "Festac", region: "Amuwo-Odofin", lat: 6.4667, lng: 3.2833, customers: 19600, utility: "EKEDC", intensity: 1.25, zones: ["Festac Town", "Mile 2", "Satellite Town"] },
  { id: "badagry", name: "Badagry", region: "Badagry", lat: 6.4150, lng: 2.8870, customers: 11800, utility: "EKEDC", intensity: 1.3, zones: ["Badagry Town", "Ajara", "Ibereko"] },
  { id: "epe", name: "Epe", region: "Epe", lat: 6.5844, lng: 3.9836, customers: 9600, utility: "EKEDC", intensity: 1.2, zones: ["Epe Town", "Ejirin", "Itoikin"] },
  { id: "ibeju-lekki", name: "Ibeju-Lekki", region: "Ibeju-Lekki", lat: 6.4667, lng: 3.7500, customers: 8900, utility: "EKEDC", intensity: 1.15, zones: ["Awoyaya", "Bogije", "Akodo"] },
  { id: "ifako-ijaiye", name: "Ifako-Ijaiye", region: "Ifako-Ijaiye", lat: 6.6333, lng: 3.2833, customers: 16900, utility: "Ikeja Electric", intensity: 1.35, zones: ["Iju", "Obawole", "Iju-Ishaga"] },
  { id: "lagos-island", name: "Lagos Island", region: "Lagos Island", lat: 6.4550, lng: 3.3960, customers: 15200, utility: "EKEDC", intensity: 0.9, zones: ["Marina", "Idumota", "Obalende"] },
  { id: "ojo", name: "Ojo", region: "Ojo", lat: 6.4667, lng: 3.1833, customers: 18400, utility: "EKEDC", intensity: 1.4, zones: ["Alaba", "Iba", "Okokomaiko"] },
  { id: "oshodi-isolo", name: "Oshodi-Isolo", region: "Oshodi-Isolo", lat: 6.5550, lng: 3.3130, customers: 24900, utility: "Ikeja Electric", intensity: 1.5, zones: ["Oshodi", "Isolo", "Ejigbo"] },
  { id: "shomolu", name: "Shomolu", region: "Shomolu", lat: 6.5380, lng: 3.3870, customers: 20300, utility: "EKEDC", intensity: 1.3, zones: ["Shomolu", "Bariga", "Pedro"] },
];

const REPORTERS = [
  "A. Adeyemi", "C. Okonkwo", "B. Ogunleye", "F. Balogun", "N. Eze",
  "T. Salami", "K. Adebayo", "M. Bello", "O. Nwosu", "S. Lawal",
  "I. Danjuma", "U. Obi", "H. Yusuf", "P. Adeleke", "Grid Watch volunteer",
];

const NOTES: Record<Cause, string[]> = {
  weather: [
    "Heavy rain and wind brought the lines down on our street.",
    "Thunderstorm tripped the whole compound, neighbours too.",
    "Storm blew a branch onto the service drop, then total blackout.",
    "Downpour flooded the transformer base and it cut out.",
  ],
  equipment: [
    "Transformer on the corner sparked and went off.",
    "Heard a loud pop from the transformer, then everywhere dark.",
    "Feeder breaker tripped at the substation — whole area out.",
    "Pole-mounted fuse burnt out, my side of the street only.",
  ],
  vegetation: [
    "Overgrown branches touching the lines behind the market.",
    "Tree fell across the low-tension wires during the wind.",
    "Bush growing into the pole hardware keeps tripping us.",
  ],
  wildlife: [
    "Bird flew into the transformer — flash and then nothing.",
    "Something shorted on the pole, there was a burnt smell.",
    "Lizard on the cut-out caused a flash at the pole.",
  ],
  overload: [
    "Load shedding again on our feeder, no notice this time.",
    "Evening peak dropped the feeder for the whole street.",
    "Everything went off when the estate generators switched over.",
    "Band B feeder cut without any schedule.",
  ],
  planned: [
    "DisCo notice said they are working on our feeder today.",
    "Crews are replacing a pole on the next street.",
    "Scheduled maintenance window on our injection substation.",
  ],
  unknown: [
    "Power just went, no notice and no sound from the transformer.",
    "Whole street dark, nobody has information from the DisCo.",
    "Breaker is up at the panel but there is no supply.",
  ],
};

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MONTH_WEIGHT = [1.0, 0.95, 0.75, 0.6, 0.55, 1.25, 1.75, 1.6, 0.95, 0.7, 0.85, 1.05];
const HOUR_WEIGHT = [
  0.35, 0.3, 0.28, 0.25, 0.25, 0.4, 0.85, 1.0, 0.8, 0.6, 0.55, 0.6,
  0.7, 0.85, 1.15, 1.3, 1.45, 1.6, 1.7, 1.55, 1.2, 0.9, 0.6, 0.45,
];
const DURATION_BASE: Record<Cause, number> = {
  weather: 215, equipment: 145, vegetation: 125, wildlife: 62,
  overload: 90, planned: 235, unknown: 105,
};
const CAUSE_WEIGHT: [Cause, number][] = [
  ["weather", 0.32], ["equipment", 0.24], ["vegetation", 0.13], ["wildlife", 0.09],
  ["overload", 0.09], ["planned", 0.1], ["unknown", 0.03],
];

const OUTAGE_INSERT = `INSERT INTO outages (community_id, zone, started_ms, restored_ms, cause, affected, reporter, notes, confirms, created_ms)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

function pick<T>(rnd: () => number, items: T[]): T {
  return items[Math.floor(rnd() * items.length)];
}

function weighted<T>(rnd: () => number, pairs: [T, number][]): T {
  const total = pairs.reduce((s, [, w]) => s + w, 0);
  let r = rnd() * total;
  for (const [v, w] of pairs) {
    r -= w;
    if (r <= 0) return v;
  }
  return pairs[pairs.length - 1][0];
}

function pickHour(rnd: () => number): number {
  return weighted(
    rnd,
    HOUR_WEIGHT.map((w, h) => [h, w] as [number, number]),
  );
}

/** Ids are stable, so each community's generated history is independent of seeding order. */
function hashId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Ensure every seeded community exists. New ones (including on a database that
 * already has history) get their own 14 months of generated outages; the staged
 * live picture is only added to an empty database.
 *
 * The community insert is conditional, so two instances starting at once cannot
 * both generate history for the same community.
 */
export async function seed(): Promise<void> {
  const existing = new Set(
    (await db.all<{ id: string }>("SELECT id FROM communities")).map((r) => r.id),
  );
  const fresh = existing.size === 0;
  const now = Date.now();
  const added: string[] = [];

  for (const c of SEED_COMMUNITIES) {
    if (existing.has(c.id)) continue;
    const inserted = await db.get<{ id: string }>(
      `INSERT OR IGNORE INTO communities (id, name, region, lat, lng, customers, utility)
       VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      [c.id, c.name, c.region, c.lat, c.lng, c.customers, c.utility],
    );
    if (!inserted) continue;
    await db.write(seedHistory(c, now));
    added.push(c.name);
  }

  if (fresh) await db.write(seedLivePicture(now));
  if (added.length) console.log(`   + seeded ${added.join(", ")}`);
}

function seedHistory(c: SeedCommunity, now: number): Statement[] {
  const rnd = mulberry32(hashId(c.id) ^ 20261205);
  const statements: Statement[] = [];

  const start = new Date(now);
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCMonth(start.getUTCMonth() - 13);

  const yearly = 16 * c.intensity;
  let carry = 0;
  for (let m = 0; m < 14; m++) {
    const monthDate = new Date(start);
    monthDate.setUTCMonth(start.getUTCMonth() + m);
    const monthIdx = monthDate.getUTCMonth();
    const expected = (yearly / 12) * MONTH_WEIGHT[monthIdx] + carry;
    const n = Math.max(0, Math.floor(expected + rnd() * 0.9));
    carry = Math.max(-0.4, Math.min(1.4, expected - n));
    for (let i = 0; i < n; i++) {
      const day = 1 + Math.floor(rnd() * 27);
      const started = Date.UTC(
        monthDate.getUTCFullYear(),
        monthIdx,
        day,
        pickHour(rnd),
        Math.floor(rnd() * 60),
      );
      if (started > now - 12 * 60 * 60 * 1000) continue;
      const cause = weighted(rnd, CAUSE_WEIGHT);
      const base = DURATION_BASE[cause];
      const factor = Math.exp((rnd() - 0.45) * 1.15);
      const minutes = Math.max(4, Math.round(base * factor));
      const fraction = rnd() < 0.09 ? 0.45 + rnd() * 0.5 : 0.03 + rnd() * 0.32;
      const affected = Math.max(12, Math.round(c.customers * fraction));
      const reporter = rnd() < 0.12 ? null : pick(rnd, REPORTERS);
      const notes = rnd() < 0.18 ? null : pick(rnd, NOTES[cause]);
      // Roughly half of reports come from one street or feeder; the rest are community-wide.
      const zone = rnd() < 0.55 ? pick(rnd, c.zones) : null;
      statements.push({
        sql: OUTAGE_INSERT,
        args: [
          c.id,
          zone,
          started,
          started + minutes * 60_000,
          cause,
          affected,
          reporter,
          notes,
          Math.floor(rnd() * 26 * (affected / c.customers + 0.3)),
          started + Math.round(rnd() * 9 * 60_000),
        ],
      });
    }
  }
  return statements;
}

function seedLivePicture(now: number): Statement[] {
  const rnd = mulberry32(20261205);

  // A believable live picture: three outages still in progress and one just restored.
  const live: {
    id: string;
    zone: string;
    cause: Cause;
    hoursAgo: number;
    affected: number;
    reporter: string;
  }[] = [
    { id: "mushin", zone: "Idi-Oro", cause: "vegetation", hoursAgo: 3.4, affected: 1650, reporter: "S. Lawal" },
    { id: "ketu", zone: "Alapere", cause: "equipment", hoursAgo: 1.1, affected: 2140, reporter: "C. Okonkwo" },
    { id: "ajah", zone: "Ajah Road", cause: "weather", hoursAgo: 0.55, affected: 980, reporter: "Grid Watch volunteer" },
  ];

  const statements = live.map((l) => {
    const started = now - l.hoursAgo * 3_600_000;
    return {
      sql: OUTAGE_INSERT,
      args: [
        l.id,
        l.zone,
        started,
        null,
        l.cause,
        l.affected,
        l.reporter,
        pick(rnd, NOTES[l.cause]),
        Math.floor(4 + rnd() * 20),
        started + 2 * 60_000,
      ],
    };
  });

  const justRestored = now - 26 * 60_000;
  statements.push({
    sql: OUTAGE_INSERT,
    args: [
      "surulere",
      "Bode Thomas",
      justRestored - 96 * 60_000,
      justRestored,
      "overload",
      4200,
      "F. Balogun",
      "Crews re-routed the feeder and restored the street.",
      31,
      justRestored - 94 * 60_000,
    ],
  });
  return statements;
}
