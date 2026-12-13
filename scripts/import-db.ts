import { createClient } from "@libsql/client/web";
import { readFileSync } from "node:fs";

const url =
  process.env.LAYERBASE_DATABASE_URL ??
  process.env.LIBSQL_URL ??
  process.env.TURSO_DATABASE_URL ??
  process.env.POWERWATCH_DATABASE_URL;
const token =
  process.env.LAYERBASE_AUTH_TOKEN ??
  process.env.LIBSQL_AUTH_TOKEN ??
  process.env.TURSO_AUTH_TOKEN ??
  process.env.POWERWATCH_AUTH_TOKEN ??
  "";

if (!url) {
  console.error("Set LAYERBASE_DATABASE_URL (or LIBSQL_URL/TURSO_DATABASE_URL/POWERWATCH_DATABASE_URL).");
  process.exit(1);
}

const file = process.argv[2] ?? "data/powerwatch.sql";
const sql = readFileSync(file, "utf8");

const client = createClient({ url, authToken: token });
await client.executeMultiple(sql);
console.log(`Imported ${file} into ${url}`);

const communities = await client.execute("SELECT COUNT(*) AS n FROM communities");
const outages = await client.execute("SELECT COUNT(*) AS n FROM outages");
console.log("communities:", communities.rows[0].n);
console.log("outages:", outages.rows[0].n);