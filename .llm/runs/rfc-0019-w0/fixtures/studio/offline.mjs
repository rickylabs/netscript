import { networkEvidence, offline, ready, ui } from "./policy.mjs";
import { chromium } from "playwright";
import { contentType, hash, studioAssets } from "./assets.mjs";
import { spawn } from "node:child_process";
import { closeSync, readFileSync, writeFileSync } from "node:fs";
import { once } from "node:events";
// boot.sh passed the seed on a private fd after verifying it via the database client.
const seed = readFileSync(3, "utf8").trim();
closeSync(3);
if (!/^w0-[a-f0-9]{32}$/.test(seed)) {
  throw new Error("Invalid fixture challenge");
}
const engine = process.env.ENGINE;
const pgweb = process.argv[2] === "pgweb";
const assets = pgweb ? null : studioAssets("/opt/studio");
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
    port: Number(url.port),
    blocked,
    ui: url.href === ui(pgweb),
  });
  if (blocked) return route.abort();
  if (!pgweb && url.origin === "http://127.0.0.1:4984") {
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
], { detached: true, stdio: "ignore" });
let status = 0, readyMs = null, schema = false, observed = null;
try {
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
} catch {
  /* Report the failed stage below without printing credentials. */
} finally {
  await browser.close();
  if (processGroup.exitCode === null && processGroup.signalCode === null) {
    const exit = once(processGroup, "exit");
    process.kill(-processGroup.pid, "SIGTERM");
    await exit;
  }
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
    observed,
    read: observed !== null,
    requests,
    server,
    bound,
    lock: hash(readFileSync("package-lock.json")),
    assets: assets?.digest ?? null,
  }),
);
