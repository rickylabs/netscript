import {
  announcement,
  hosted,
  networkEvidence,
  offline,
  ready,
  refusal,
  ui,
} from "./policy.mjs";
import { chromium } from "playwright";
import { contentType, distribution, hash } from "./assets.mjs";
import { spawn } from "node:child_process";
import { closeSync, readFileSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { stripVTControlCharacters } from "node:util";
import { setTimeout as wait } from "node:timers/promises";
// boot.sh passed the seed on a private fd after verifying it via the database client.
const seed = readFileSync(3, "utf8").trim();
closeSync(3);
if (!/^w0-[a-f0-9]{32}$/.test(seed)) {
  throw new Error("Invalid fixture challenge");
}
const engine = process.env.ENGINE;
// Check the driver independently of Studio. Never count this as a UI read.
async function readMysql() {
  const { createConnection } = await import("mysql2/promise");
  const { drizzle } = await import("drizzle-orm/mysql2");
  const { mysqlTable, varchar } = await import("drizzle-orm/mysql-core");
  const client = await createConnection(process.env.DATABASE_URL);
  try {
    const probe = mysqlTable("w0_probe", { value: varchar({ length: 64 }) });
    const rows = await drizzle({ client }).select().from(probe);
    if (rows.length !== 1 || rows[0].value !== seed) {
      throw new Error("Invalid MySQL read");
    }
    return hash(rows[0].value);
  } finally {
    await client.end();
  }
}
const mysql2 = engine === "mysql" ? await readMysql() : undefined;
const pgweb = process.argv[2] === "pgweb";
const { assets, kit } = pgweb
  ? {}
  : distribution("/opt/studio", "node_modules/drizzle-kit");
const target = kit ? new URL(hosted).href : ui(pgweb);
const dialect = engine === "postgres" ? "postgresql" : engine;
writeFileSync(
  "drizzle.config.js",
  `module.exports={dialect:"${dialect}",dbCredentials:{url:process.env.DATABASE_URL}}`,
);
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const page = await browser.newPage({
  ignoreHTTPSErrors: true,
  serviceWorkers: "block",
});
const requests = [];
await page.route("**/*", (route) => {
  const url = new URL(route.request().url());
  const blocked = !offline(url.href);
  requests.push({
    host: url.hostname,
    port: Number(url.port || (url.protocol === "https:" ? 443 : 0)),
    blocked,
    ui: url.href === target,
  });
  if (blocked) return route.abort("blockedbyclient");
  if (assets && url.origin === "http://127.0.0.1:4984") {
    const path = decodeURIComponent(url.pathname);
    const name = path === "/" ? "/index.html" : path;
    const body = assets.files.get(name);
    if (!body) return route.abort();
    return route.fulfill({
      body,
      contentType: contentType(name),
    }).catch(() => route.abort());
  }
  return route.continue();
});
await page.routeWebSocket("**/*", (ws) => {
  const url = new URL(ws.url()), blocked = !offline(url.href);
  requests.push({
    host: url.hostname,
    port: Number(url.port),
    blocked,
    ui: false,
  });
  if (blocked) return ws.close();
  ws.connectToServer();
});
const cmd = pgweb
  ? ["pgweb", "--bind=127.0.0.1", "--listen=8081", "--skip-open"]
  : [
    "node",
    "node_modules/drizzle-kit/bin.js",
    "studio",
    "--host=127.0.0.1",
    "--port=4983",
  ];
const start = performance.now();
const processGroup = spawn("strace", [
  "-f",
  "-qq",
  "-e",
  "trace=execve,bind,connect,sendto,sendmsg",
  "-s",
  "0",
  "-o",
  "/tmp/network",
  ...cmd,
], { detached: true, stdio: ["ignore", "pipe", "pipe"] });
let output = "";
for (const stream of [processGroup.stdout, processGroup.stderr]) {
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    output += chunk;
  });
}
let closed = false;
const done = once(processGroup, "close").then(() => {
  closed = true;
});
let unavailable;
async function unavailableStudio() {
  // Allow time to classify a refusal. This path cannot qualify a Studio lane.
  while (!closed && performance.now() - start < 10000) {
    if (
      engine !== "mssql" &&
      stripVTControlCharacters(output).includes(announcement)
    ) break;
    await wait(25);
  }
  const diagnostic = refusal(
    engine,
    stripVTControlCharacters(output),
    processGroup.exitCode,
  );
  if (diagnostic.reason === "hosted-ui") {
    // Chromium observes the advertised URL. The route above aborts it before DNS or HTTP.
    try {
      await page.goto(hosted, { timeout: 5000, waitUntil: "commit" });
      throw new Error("Unexpected hosted UI response");
    } catch (error) {
      if (!error.message.includes("net::ERR_BLOCKED_BY_CLIENT")) {
        throw new Error("Failed to intercept the hosted UI");
      }
    }
    if (
      closed || processGroup.exitCode !== null ||
      processGroup.signalCode !== null
    ) {
      throw new Error("Studio terminated unexpectedly");
    }
  }
  return { ...kit, ...diagnostic };
}
let status = 0, readyMs = null, schema = false, observed = null;
try {
  if (kit) {
    unavailable = await unavailableStudio();
  } else {
    const elapsed = () => performance.now() - start;
    ({ status, readyMs } = await ready(
      pgweb,
      elapsed,
      async (endpoint, timeout) => {
        const response = await page.goto(endpoint, {
          timeout,
          waitUntil: "commit",
        });
        if (response.status() === 200) {
          await page.getByText("w0_probe", { exact: true }).first().waitFor({
            timeout: Math.max(1, 5000 - elapsed()),
          });
        }
        return response.status();
      },
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 75));
        return true;
      },
    ));
    if (readyMs !== null) {
      await page.getByText("w0_probe", { exact: true }).first().click({
        timeout: 5000,
      });
      schema = true;
      const row = page.getByText(seed, { exact: true }).first();
      await row.waitFor({ timeout: 5000 });
      const value = (await row.innerText({ timeout: 1000 })).trim();
      if (value === seed) observed = hash(value);
    }
  }
} catch (error) {
  if (kit) throw error;
  /* Report the failed stage below without printing credentials. */
} finally {
  await browser.close();
  if (processGroup.exitCode === null && processGroup.signalCode === null) {
    process.kill(-processGroup.pid, "SIGTERM");
  }
  await done;
}
const { launched, bound, server } = networkEvidence(
  readFileSync("/tmp/network", "utf8"),
  pgweb,
);
console.log(
  JSON.stringify({
    engine,
    tool: pgweb ? "pgweb" : "studio",
    status,
    readyMs,
    schema,
    launched,
    challenge: hash(seed),
    mysql2,
    observed,
    read: observed !== null,
    requests,
    server,
    bound,
    lock: hash(readFileSync("package-lock.json")),
    assets: assets?.digest ?? null,
    unavailable,
  }),
);
