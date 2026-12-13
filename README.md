# PowerWatch

Lagos electricity outage intelligence: community outage reports, reliability metrics (SAIDI/SAIFI/CAIDI/ASAI), and outage patterns.

## Stack

- API: Bun + TypeScript (local dev server and Vercel function)
- Web: React + Vite
- Data: SQLite locally; any libSQL provider in production (Turso, Layerbase Cloud, or self-hosted sqld)

## Local development

```bash
bun install
cd web && bun install && cd ..
bun run dev:server   # API on 127.0.0.1:8787
bun run dev:web      # Vite on 5173
```

The API uses `data/powerwatch.db` by default. Override the data directory with `POWERWATCH_DATA`.

## Checks

```bash
bun run typecheck
bun test
cd web && bun run build
```

## Exporting the database

```bash
bun run db:export
```

Writes `data/powerwatch-export.db` (SQLite, WAL mode) and `data/powerwatch.sql`. Use these to seed a hosted libSQL database.

## Deploying to Vercel

1. Create a libSQL database. Any provider works:
   - Turso: `turso db import data/powerwatch-export.db`
   - Layerbase Cloud: create a libSQL database, then run `LAYERBASE_DATABASE_URL=... LAYERBASE_AUTH_TOKEN=... bun run db:import`
   - Self-hosted sqld: load `data/powerwatch.sql` into it
2. Set one of these pairs in the Vercel project (Production and Preview):
   - `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`
   - `LAYERBASE_DATABASE_URL` + `LAYERBASE_AUTH_TOKEN`
   - `LIBSQL_URL` + `LIBSQL_AUTH_TOKEN`
   - `POWERWATCH_DATABASE_URL` + `POWERWATCH_AUTH_TOKEN`
3. Deploy: `vercel` (or push to GitHub and import the repo in Vercel).

`vercel.json` rewrites all `/api/*` requests to the single `/api/index` function, which keeps multi-segment paths such as `/api/outages/123/confirm` working.

The API throws on startup if no remote database URL is set, because Vercel's filesystem is read-only.

## Importing the SQL dump

```bash
# Turso
turso db shell <db-name> < data/powerwatch.sql
# Any SQLite/libSQL shell
sqlite3 new.db < data/powerwatch.sql
```