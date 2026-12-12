import { join, normalize } from "node:path";
import type { Server, ServerWebSocket } from "bun";
import {
  closeStaleOutages,
  confirmOutage,
  countOutages,
  countStaleCandidates,
  foldOpenOutages,
  getOngoing,
  insertOutage,
  listAllOutages,
  listCommunities,
  listOpenOutages,
  listOutagesByCommunity,
  listZones,
  restoreOutage,
} from "./db";
import {
  buildPatterns,
  computeOverall,
  durationMin,
  estimateAffected,
  monthSeries,
  scoreCommunities,
} from "./metrics";
import { CAUSES, type Cause, type Community, type Outage } from "./types";

const DIST = join(import.meta.dir, "..", "web", "dist");
const DAY = 86_400_000;

type Client = ServerWebSocket<{ id: number }>;
const clients = new Set<Client>();
let nextClientId = 1;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function broadcast(message: unknown): void {
  const payload = JSON.stringify(message);
  for (const client of clients) {
    try {
      client.send(payload);
    } catch {
      clients.delete(client);
    }
  }
}

function parseDays(url: URL, fallback = 90): number {
  const raw = Number(url.searchParams.get("days") ?? fallback);
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(400, Math.max(1, Math.round(raw)));
}

async function communityMap(): Promise<Map<string, Community>> {
  return new Map((await listCommunities()).map((c) => [c.id, c]));
}

/* ------------------------------ rate limiting ----------------------------- */

const RATE_LIMITS = {
  report: {
    max: Math.max(1, Number(process.env.POWERWATCH_REPORT_LIMIT ?? 8) || 8),
    windowMs: 10 * 60_000,
  },
  confirm: { max: 30, windowMs: 60_000 },
  sweep: { max: 6, windowMs: 10 * 60_000 },
} as const;

// A street/estate report covers a smaller slice of a community than a whole-community one.
const ZONE_ESTIMATE = { defaultShare: 0.02, maxShare: 0.12 };

// Outages still open after this long are cleared: no restoration was ever reported.
const STALE_HOURS = Math.max(1, Number(process.env.POWERWATCH_STALE_HOURS ?? 12) || 12);

function staleCutoff(): number {
  return Date.now() - STALE_HOURS * 3_600_000;
}

export async function sweepStale(): Promise<number> {
  const closed = await closeStaleOutages(staleCutoff());
  if (closed.length) {
    broadcast({ type: "outage:stale", count: closed.length, at: Date.now() });
    console.log(`   cleared ${closed.length} outage(s) open longer than ${STALE_HOURS}h`);
  }
  return closed.length;
}

const rateHits = new Map<string, number[]>();

/** Returns seconds to wait when the caller is over budget, otherwise null. */
function rateLimited(
  ip: string,
  scope: keyof typeof RATE_LIMITS,
): number | null {
  const { max, windowMs } = RATE_LIMITS[scope];
  const key = `${scope}:${ip}`;
  const now = Date.now();
  const hits = (rateHits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= max) {
    rateHits.set(key, hits);
    return Math.max(1, Math.ceil((windowMs - (now - hits[0])) / 1000));
  }
  hits.push(now);
  rateHits.set(key, hits);
  return null;
}

function tooMany(retryAfter: number): Response {
  return new Response(
    JSON.stringify({
      error: `Too many reports from this connection. Try again in ${retryAfter} seconds.`,
    }),
    {
      status: 429,
      headers: { "content-type": "application/json; charset=utf-8", "retry-after": String(retryAfter) },
    },
  );
}

async function outagesInWindow(days: number, communityId: string | null): Promise<Outage[]> {
  const from = Date.now() - days * DAY;
  const all = await listAllOutages();
  return all.filter(
    (o) => o.startedMs >= from && (!communityId || o.communityId === communityId),
  );
}

/** Match a restoration to an open outage, preferring the same street or estate. */
function pickForRestoration(open: Outage[], zone: string | null): Outage | null {
  if (!open.length) return null;
  if (zone) {
    const wanted = zone.toLowerCase();
    return open.find((o) => o.zone?.toLowerCase() === wanted) ?? (open.length === 1 ? open[0] : null);
  }
  return open.find((o) => o.zone === null) ?? (open.length === 1 ? open[0] : null);
}

function serializeOutage(o: Outage, communities: Map<string, Community>) {
  const c = communities.get(o.communityId);
  return {
    ...o,
    community: c ?? null,
    durationMin: Math.round(durationMin(o, Date.now())),
  };
}

/* ---------------------------- payload builders --------------------------- */

async function buildBootstrap(days = 30) {
  const communities = await listCommunities();
  const byId = new Map(communities.map((c) => [c.id, c]));
  const all = await listAllOutages();
  const now = Date.now();
  const active = all
    .filter((o) => o.restoredMs === null && !o.closedStale)
    .sort((a, b) => b.startedMs - a.startedMs);
  const since = now - days * DAY;
  const windowed = all.filter((o) => o.startedMs >= since);
  const restored24h = all.filter((o) => o.restoredMs !== null && o.restoredMs > now - DAY);
  const recentRestores = all.filter(
    (o) => o.restoredMs !== null && o.startedMs > now - 30 * DAY,
  );
  const avgRestore30d = recentRestores.length
    ? recentRestores.reduce((s, o) => s + durationMin(o, now), 0) / recentRestores.length
    : 0;

  const activity = all
    .filter((o) => o.createdMs > now - 10 * DAY && !o.closedStale)
    .sort((a, b) => b.createdMs - a.createdMs)
    .slice(0, 24)
    .map((o) => ({
      id: o.id,
      kind: o.restoredMs ? "restored" : "reported",
      at: o.restoredMs ?? o.createdMs,
      cause: o.cause,
      affected: o.affected,
      confirms: o.confirms,
      community: byId.get(o.communityId) ?? null,
      durationMin: Math.round(durationMin(o, now)),
    }))
    .sort((a, b) => b.at - a.at);

  const ongoingCommunities = new Set(active.map((o) => o.communityId));
  const outagesByCommunity = new Map<string, Outage[]>();
  for (const o of all) {
    const list = outagesByCommunity.get(o.communityId) ?? [];
    list.push(o);
    outagesByCommunity.set(o.communityId, list);
  }

  return {
    now,
    zones: await listZones(),
    communities: communities.map((c) => {
      const mine = outagesByCommunity.get(c.id) ?? [];
      const last = mine.find((o) => o.restoredMs !== null);
      return {
        ...c,
        active: ongoingCommunities.has(c.id),
        outageCount365: mine.filter((o) => o.startedMs > now - 365 * DAY).length,
        lastRestoredMs: last?.restoredMs ?? null,
      };
    }),
    active: active.map((o) => serializeOutage(o, byId)),
    activity,
    stats: {
      communities: communities.length,
      customers: communities.reduce((s, c) => s + c.customers, 0),
      activeOutages: active.length,
      customersAffected: active.reduce((s, o) => s + o.affected, 0),
      restored24h: restored24h.length,
      avgRestore30d,
      outages30d: windowed.length,
      openCommunities: ongoingCommunities.size,
      staleCandidates: await countStaleCandidates(staleCutoff()),
      staleHours: STALE_HOURS,
    },
  };
}

async function buildReliability(days: number, communityId: string | null) {
  const now = Date.now();
  const from = now - days * DAY;
  const communities = await listCommunities();
  const scope = communityId ? communities.filter((c) => c.id === communityId) : communities;
  const byId = new Map(communities.map((c) => [c.id, c]));
  // Stale-closed outages have no known restoration time, so they would distort
  // durations and availability. They stay in the database and the CSV export.
  const outages = (await outagesInWindow(days, communityId)).filter((o) => !o.closedStale);
  const scores = scoreCommunities(scope, outages, from, now);
  const overall = computeOverall(scope, outages, from, now);
  const series = monthSeries(scope, outages, Math.min(12, Math.max(3, Math.round(days / 30))), now);

  const notable = [...outages]
    .map((o) => serializeOutage(o, byId))
    .sort((a, b) => b.affected * b.durationMin - a.affected * a.durationMin)
    .slice(0, 6);

  return {
    now,
    days,
    from,
    community: communityId ? byId.get(communityId) ?? null : null,
    communities: scores,
    overall,
    series,
    notable,
    totalOutages: outages.length,
  };
}

async function buildPatternsPayload(days: number, communityId: string | null) {
  const now = Date.now();
  const communities = await listCommunities();
  const scope = communityId ? communities.filter((c) => c.id === communityId) : communities;
  const outages = (await outagesInWindow(days, communityId)).filter((o) => !o.closedStale);
  const patterns = buildPatterns(
    outages,
    now,
    scope,
    Math.min(12, Math.max(3, Math.round(days / 30))),
  );

  // Reliability ranks that give the patterns a community dimension.
  const reliability = scoreCommunities(scope, outages, now - days * DAY, now);

  return {
    now,
    days,
    community: communityId ? communities.find((c) => c.id === communityId) ?? null : null,
    patterns,
    reliability: reliability.map((r) => ({
      id: r.id,
      name: r.name,
      saidi: r.saidi,
      saifi: r.saifi,
      outageCount: r.outageCount,
      grade: r.grade,
      ongoing: r.ongoing,
    })),
  };
}

/* -------------------------------- reports -------------------------------- */

async function validateReport(body: any):
  Promise<
    | { ok: true; value: {
        communityId: string;
        zone: string | null;
        kind: "outage" | "restoration";
        cause: Cause;
        affected: number;
        reporter: string | null;
        notes: string | null;
        atMs: number;
      } }
    | { ok: false; error: string }
  > {
  if (!body || typeof body !== "object") return { ok: false, error: "Invalid request body." };
  const communities = await communityMap();
  const communityId = String(body.communityId ?? "");
  if (!communities.has(communityId)) return { ok: false, error: "Select a valid community." };

  const kind = body.kind === "restoration" ? "restoration" : "outage";
  const cause = String(body.cause ?? "unknown") as Cause;
  if (!CAUSES.includes(cause)) return { ok: false, error: "Unknown cause category." };

  const affectedRaw = Number(body.affected);
  const customers = communities.get(communityId)!.customers;
  // The per-report ceiling is applied where the outage is stored (estimateAffected).
  const affected = Number.isFinite(affectedRaw) ? Math.max(0, Math.round(affectedRaw)) : 0;

  const reporter = typeof body.reporter === "string" ? body.reporter.trim().slice(0, 60) : "";
  const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 400) : "";
  const zoneText =
    typeof body.zone === "string" ? body.zone.trim().replace(/\s+/g, " ").slice(0, 60) : "";

  let atMs = Date.now();
  if (typeof body.startedAt === "string" && body.startedAt) {
    const parsed = Date.parse(body.startedAt);
    if (!Number.isFinite(parsed)) return { ok: false, error: "That start time is not valid." };
    if (parsed > Date.now() + 5 * 60_000) return { ok: false, error: "Start time cannot be in the future." };
    if (parsed < Date.now() - 60 * DAY) return { ok: false, error: "Reports are limited to the last 60 days." };
    atMs = parsed;
  }

  return {
    ok: true,
    value: {
      communityId,
      zone: zoneText || null,
      kind,
      cause,
      affected: kind === "outage" ? affected : customers,
      reporter: reporter || null,
      notes: notes || null,
      atMs,
    },
  };
}

async function handleReport(req: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Could not read that report." }, 400);
  }
  const parsed = await validateReport(body);
  if (!parsed.ok) return json({ error: parsed.error }, 400);
  const v = parsed.value;

  if (v.kind === "restoration") {
    const byId = await communityMap();
    const open = await listOpenOutages(v.communityId);
    const ongoing = pickForRestoration(open, v.zone);
    if (!ongoing) {
      const name = byId.get(v.communityId)?.name ?? "this community";
      return json(
        {
          error: open.length
            ? `Several outages are open in ${name}. Choose the street or estate in the form.`
            : "No open outage is logged for this community. Report the outage first.",
        },
        409,
      );
    }
    // Minute-precision form input can land just before the outage start; clamp it.
    const restoredMs = Math.max(ongoing.startedMs, v.atMs);
    const restored = await restoreOutage(ongoing.id, restoredMs);
    broadcast({ type: "outage:restored", outage: serializeOutage(restored!, byId), at: Date.now() });
    return json({ ok: true, outage: serializeOutage(restored!, byId) }, 201);
  }

  const byId = await communityMap();
  const now = Date.now();
  const community = byId.get(v.communityId)!;
  const zone = v.zone;
  const history = await listOutagesByCommunity(v.communityId);
  const zoneHistory = zone
    ? history.filter((o) => o.zone?.toLowerCase() === zone.toLowerCase())
    : history;

  // A report that matches an open outage for the same street (or a whole-community
  // one, which covers every street) describes that interruption — however long it
  // has run — so it folds in rather than double-counting SAIFI and SAIDI.
  const existing = await getOngoing(v.communityId, zone);
  if (existing) {
    // A whole-community report describes a wider event than the street record it
    // matches: the record is promoted, and its street-sized customer count is
    // raised to the whole-community estimate (same cap as any first report, once).
    const widenTo =
      zone === null && existing.zone !== null
        ? estimateAffected(community.customers, history, v.affected)
        : undefined;
    const merged = await confirmOutage(existing.id, { startedMs: v.atMs, widenTo });
    // One whole-community event: when the report widened the record, any other open
    // street records are folded into it, so it is not counted (or shown) twice.
    const outage =
      widenTo === undefined
        ? merged!
        : (await foldOpenOutages(v.communityId, existing.id)) ?? merged!;
    const payload = serializeOutage(outage, byId);
    broadcast({ type: "outage:confirmed", outage: payload, at: now });
    return json({ ok: true, merged: true, outage: payload });
  }

  const outage = await insertOutage({
    communityId: v.communityId,
    zone,
    startedMs: v.atMs,
    cause: v.cause,
    affected: estimateAffected(
      community.customers,
      zoneHistory,
      v.affected,
      zone ? ZONE_ESTIMATE : undefined,
    ),
    reporter: v.reporter,
    notes: v.notes,
    createdMs: now,
  });
  const payload = serializeOutage(outage, byId);
  broadcast({ type: "outage:new", outage: payload, at: now });
  return json({ ok: true, merged: false, outage: payload }, 201);
}

function csvEscape(value: unknown): string {
  const s = String(value ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function buildCsv(days: number, communityId: string | null): Promise<string> {
  const byId = await communityMap();
  const rows = (await outagesInWindow(days, communityId)).sort((a, b) => a.startedMs - b.startedMs);
  const header = [
    "outage_id", "community", "zone", "region", "utility", "started_at", "restored_at",
    "duration_minutes", "cause", "customers_affected", "reporter", "confirmations", "status",
  ];
  const lines = [header.join(",")];
  for (const o of rows) {
    const c = byId.get(o.communityId);
    lines.push(
      [
        o.id,
        c?.name,
        o.zone,
        c?.region,
        c?.utility,
        new Date(o.startedMs).toISOString(),
        o.restoredMs ? new Date(o.restoredMs).toISOString() : "",
        Math.round(durationMin(o, Date.now())),
        o.cause,
        o.affected,
        o.reporter,
        o.confirms,
        o.restoredMs ? "restored" : o.closedStale ? "stale" : "ongoing",
      ].map(csvEscape).join(","),
    );
  }
  return lines.join("\n");
}

/* --------------------------------- router -------------------------------- */

/**
 * The request handler, independent of how it is served: a local Bun server, or a
 * Vercel Function mounted under a path prefix.
 */
export function createHandler({
  base = "",
  ready = Promise.resolve(),
}: { base?: string; ready?: Promise<void> } = {}) {
  async function fetch(
    req: Request,
    srv: Server<{ id: number }>,
  ): Promise<Response | undefined> {
    await ready;
    const url = new URL(req.url);
    const path =
      base && url.pathname.startsWith(base)
        ? url.pathname.slice(base.length) || "/"
        : url.pathname;

    if (path === "/ws") {
      if (srv.upgrade(req, { data: { id: nextClientId++ } })) return;
      return new Response("WebSocket upgrade failed", { status: 400 });
    }

    if (path.startsWith("/api/")) {
      if (path === "/api/bootstrap") return json(await buildBootstrap());
      if (path === "/api/reliability") {
        const community = url.searchParams.get("community");
        return json(
          await buildReliability(parseDays(url), community && community !== "all" ? community : null),
        );
      }
      if (path === "/api/patterns") {
        const community = url.searchParams.get("community");
        return json(
          await buildPatternsPayload(
            parseDays(url, 365),
            community && community !== "all" ? community : null,
          ),
        );
      }
      if (path === "/api/communities") return json({ communities: await listCommunities() });
      if (path === "/api/health") {
        return json({ ok: true, outages: await countOutages(), uptime: process.uptime() });
      }
      if (path === "/api/outages.csv") {
        const community = url.searchParams.get("community");
        const csv = await buildCsv(
          parseDays(url),
          community && community !== "all" ? community : null,
        );
        return new Response(csv, {
          headers: {
            "content-type": "text/csv; charset=utf-8",
            "content-disposition": `attachment; filename="powerwatch-outages-${parseDays(url)}d.csv"`,
          },
        });
      }
      if (path === "/api/outages/sweep" && req.method === "POST") {
        const wait = rateLimited(srv.requestIP(req)?.address ?? "local", "sweep");
        if (wait) return tooMany(wait);
        return json({ ok: true, closed: await sweepStale(), staleHours: STALE_HOURS });
      }
      const confirmMatch = path.match(/^\/api\/outages\/(\d+)\/confirm$/);
      if (confirmMatch && req.method === "POST") {
        const wait = rateLimited(srv.requestIP(req)?.address ?? "local", "confirm");
        if (wait) return tooMany(wait);
        const outage = await confirmOutage(Number(confirmMatch[1]));
        if (!outage) return json({ error: "Outage not found." }, 404);
        const payload = serializeOutage(outage, await communityMap());
        broadcast({ type: "outage:confirmed", outage: payload, at: Date.now() });
        return json({ ok: true, outage: payload });
      }
      if (path === "/api/reports" && req.method === "POST") {
        const wait = rateLimited(srv.requestIP(req)?.address ?? "local", "report");
        if (wait) return tooMany(wait);
        return handleReport(req);
      }
      return json({ error: "Not found" }, 404);
    }

    // Static front end (production build, self-hosted).
    if (req.method === "GET" || req.method === "HEAD") {
      const safe = normalize(path).replace(/^(\.\.[/\\])+/, "");
      const candidate = safe === "/" || safe === "" ? "/index.html" : safe;
      const file = Bun.file(join(DIST, candidate));
      if (await file.exists()) return new Response(file);
      const index = Bun.file(join(DIST, "index.html"));
      if (await index.exists()) return new Response(index);
      return new Response(
        "PowerWatch API is running on :8787. Start the web app with `bun run dev:web`.",
        { status: 200, headers: { "content-type": "text/plain" } },
      );
    }

    return json({ error: "Not found" }, 404);
  }

  const websocket = {
    open(ws: Client) {
      clients.add(ws);
      ws.send(
        JSON.stringify({ type: "hello", clientId: ws.data.id, at: Date.now() }),
      );
    },
    close(ws: Client) {
      clients.delete(ws);
    },
  };

  return { fetch, websocket };
}

/** Housekeeping for a long-running server; serverless instances cannot keep timers. */
export function startBackgroundJobs(): void {
  setInterval(() => {
    broadcast({ type: "heartbeat", active: clients.size, at: Date.now() });
  }, 25_000);

  setInterval(() => {
    const now = Date.now();
    for (const [key, hits] of rateHits) {
      if (!hits.some((t) => now - t < RATE_LIMITS.report.windowMs)) rateHits.delete(key);
    }
  }, 5 * 60_000);

  setInterval(() => void sweepStale(), 15 * 60_000);
  void sweepStale();
}
