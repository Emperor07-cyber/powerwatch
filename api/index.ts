import { createHandler } from "../server/app";
import { initDb, remoteDatabase, seed } from "../server/db";

// Vercel serves this function at /api/index and rewrites /api/* to it, so the
// full original path (including the /api/powerwatch prefix the client uses)
// arrives in req.url and is stripped here.
const BASE = "/api/powerwatch";

if (!remoteDatabase) {
  throw new Error(
    "PowerWatch needs a libSQL database on Vercel. Set one of: " +
      "TURSO_DATABASE_URL + TURSO_AUTH_TOKEN, " +
      "LAYERBASE_DATABASE_URL + LAYERBASE_AUTH_TOKEN, " +
      "LIBSQL_URL + LIBSQL_AUTH_TOKEN, or " +
      "POWERWATCH_DATABASE_URL + POWERWATCH_AUTH_TOKEN.",
  );
}

const ready = (async () => {
  await initDb();
  await seed();
})();

Bun.serve(createHandler({ base: BASE, ready }));