import { createHandler, startBackgroundJobs } from "./app";
import { countOutages, initDb, seed } from "./db";

const PORT = Number(process.env.POWERWATCH_PORT ?? 8787);
const STALE_HOURS = Math.max(1, Number(process.env.POWERWATCH_STALE_HOURS ?? 12) || 12);

const ready = (async () => {
  await initDb();
  await seed();
})();

const server = Bun.serve({
  port: PORT,
  hostname: "127.0.0.1",
  ...createHandler({ ready }),
});

await ready;
startBackgroundJobs();

console.log(`⚡ PowerWatch API listening on http://127.0.0.1:${server.port}`);
console.log(`   ${await countOutages()} outage records · WebSocket at /ws · stale after ${STALE_HOURS}h`);
