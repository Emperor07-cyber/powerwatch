/**
 * Export the local SQLite database for Turso.
 *
 * Writes into data/ (or POWERWATCH_DATA):
 *   powerwatch-export.db  a checkpointed SQLite file -> `turso db import`
 *   powerwatch.sql        a plain SQL dump -> `turso db create --from-dump`
 *
 * The snapshot is taken with VACUUM INTO so a running API can keep writing while
 * the copy is made; the copy is then switched to WAL, which Turso requires.
 */
import { Database } from "bun:sqlite";
import { existsSync, rmSync, statSync, writeFileSync } from "node:fs";

const DATA_DIR = process.env.POWERWATCH_DATA ?? "data";
const SOURCE = `${DATA_DIR}/powerwatch.db`;
const TARGET = `${DATA_DIR}/powerwatch-export.db`;
const DUMP = `${DATA_DIR}/powerwatch.sql`;

if (!existsSync(SOURCE)) {
  console.error(`No database at ${SOURCE} — start the API once to create and seed it.`);
  process.exit(1);
}

for (const file of [TARGET, `${TARGET}-wal`, `${TARGET}-shm`, DUMP]) {
  if (existsSync(file)) rmSync(file);
}

const source = new Database(SOURCE);
source.exec("PRAGMA busy_timeout = 5000");
source.exec("PRAGMA wal_checkpoint(TRUNCATE)");
source.exec(`VACUUM INTO '${TARGET}'`);
source.close();

const snapshot = new Database(TARGET);
snapshot.exec("PRAGMA journal_mode = WAL");
snapshot.exec("PRAGMA wal_checkpoint(TRUNCATE)");
const tables = snapshot
  .query<{ name: string }, []>(
    `SELECT name FROM sqlite_master
      WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid`,
  )
  .all();
const objects = snapshot
  .query<{ type: string; name: string; sql: string }, []>(
    `SELECT type, name, sql FROM sqlite_master
      WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
      ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'view' THEN 1 WHEN 'trigger' THEN 2 ELSE 3 END, rowid`,
  )
  .all();

const literal = (value: unknown): string => {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  if (typeof value === "boolean") return value ? "1" : "0";
  if (value instanceof Uint8Array) return `X'${Buffer.from(value).toString("hex")}'`;
  return `'${String(value).replace(/'/g, "''")}'`;
};

const lines = ["PRAGMA foreign_keys=OFF;", "BEGIN TRANSACTION;"];
const counts: [string, number][] = [];
for (const object of objects) {
  if (object.type === "table") {
    lines.push(`${object.sql};`);
    const columns = snapshot
      .query<{ name: string }, []>(`PRAGMA table_info("${object.name}")`)
      .all()
      .map((c) => c.name);
    const rows = snapshot
      .query<Record<string, unknown>, []>(`SELECT * FROM "${object.name}"`)
      .all();
    counts.push([object.name, rows.length]);
    const columnList = columns.map((c) => `"${c}"`).join(", ");
    for (const row of rows) {
      lines.push(
        `INSERT INTO "${object.name}" (${columnList}) VALUES (${columns
          .map((c) => literal(row[c]))
          .join(", ")});`,
      );
    }
  } else if (object.type === "index" || object.type === "trigger" || object.type === "view") {
    lines.push(`${object.sql};`);
  }
}
lines.push("COMMIT;");
snapshot.close();

writeFileSync(DUMP, `${lines.join("\n")}\n`, "utf8");

// The snapshot is checkpointed, so its WAL sidecars hold nothing; a plain .db is
// what `turso db import` expects to receive.
for (const suffix of ["-wal", "-shm"]) {
  const path = `${TARGET}${suffix}`;
  if (existsSync(path)) rmSync(path);
}

const kb = (path: string) => `${(statSync(path).size / 1024).toFixed(0)} KB`;
console.log(`   ${TARGET}  ${kb(TARGET)}`);
console.log(`   ${DUMP}  ${kb(DUMP)}`);
for (const [name, n] of counts) console.log(`     ${name}: ${n} rows`);
