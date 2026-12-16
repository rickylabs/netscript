import { offline, ready, ui } from "./policy.mjs";
import { chromium } from "playwright";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { once } from "node:events";
const engine = process.env.ENGINE;
const pgweb = process.argv[2] === "pgweb";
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
  requests.push({ host: url.hostname, blocked, ui: url.href === ui(pgweb) });
  if (blocked) return route.abort();
  if (!pgweb && url.origin === "http://127.0.0.1:4984") {
    const path = decodeURIComponent(url.pathname);
    if (path.includes("..") || path.includes("\\")) return route.abort();
    return route.fulfill({
      path: "/opt/studio" + (path === "/" ? "/index.html" : path),
    }).catch(() => route.abort());
  }
  return route.continue();
});
await page.routeWebSocket("**/*", (ws) => {
  const url = new URL(ws.url()), blocked = !offline(url.href);
  requests.push({ host: url.hostname, blocked, ui: false });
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
  "trace=connect,sendto,sendmsg",
  "-s",
  "0",
  "-o",
  "/tmp/network",
  ...cmd,
], { detached: true, stdio: "ignore" });
let status = 0, readyMs = null, schema = false, read = false;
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
    await page.getByText("w0-authenticated-row", { exact: true }).first()
      .waitFor({ timeout: 5000 });
    read = true;
  }
} catch {
  /* Report the failed stage below without printing credentials. */
} finally {
  await browser.close();
  if (processGroup.exitCode === null) {
    const exit = once(processGroup, "exit");
    process.kill(-processGroup.pid, "SIGTERM");
    await exit;
  }
}
const network = readFileSync("/tmp/network", "utf8").split("\n").filter((l) =>
  l.includes("AF_INET")
);
const server = network.map((line) => ({
  call: line.match(/(connect|sendto|sendmsg)\(/)?.[1],
  blocked: !/"(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)"/.test(line),
}));
const hash = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
console.log(
  JSON.stringify({
    engine,
    tool: pgweb ? "pgweb" : "studio",
    status,
    readyMs,
    schema,
    read,
    requests,
    server,
    lock: hash("package-lock.json"),
    assets: pgweb ? null : hash("/opt/studio/index.html"),
  }),
);
