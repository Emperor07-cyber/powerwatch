import { createHandler } from "../../server/app";
import { initDb, remoteDatabase, seed } from "../../server/db";

// Vercel mounts this function at /api/powerwatch, so public paths arrive with that
// prefix and are mapped back onto the app's own routes.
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
