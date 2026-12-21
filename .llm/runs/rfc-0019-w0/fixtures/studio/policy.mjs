export function offline(uri) {
  let url = new URL(uri);
  if (url.protocol === "data:") return true;
  if (url.protocol === "blob:") {
    if (url.origin === "null") return false;
    url = new URL(url.origin);
  }
  return (
    ["http:", "https:", "ws:", "wss:"].includes(url.protocol) &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  );
}
export function ui(pgweb) {
  return pgweb
    ? "http://127.0.0.1:8081/"
    : "http://127.0.0.1:4984/?host=127.0.0.1&port=4983";
}
// Include schema visibility in the UI deadline. A static shell or a backend 200 is insufficient.
export async function ready(pgweb, elapsed, navigate, retry) {
  let status = 0;
  do {
    try {
      status = await navigate(ui(pgweb), Math.max(1, 5000 - elapsed()));
      if (status === 200 && elapsed() <= 5000) {
        return { status, readyMs: elapsed() };
      }
    } catch {
      // Backend may still be starting.
    }
  } while (elapsed() < 5000 && await retry());
  return { status, readyMs: null };
}
// strace -f can split an exec or bind. Match the start, thread and
// successful return so an unrelated process cannot satisfy the probe.
function succeeded(lines, call, matches) {
  const pending = new Set();
  for (const line of lines) {
    const prefix = /^\s*(?:(\d+)\s+)?/.exec(line);
    const tid = prefix[1];
    const syscall = line.slice(prefix[0].length);
    if (syscall.startsWith("<... " + call + " resumed>")) {
      if (pending.delete(tid) && /\)\s+= 0$/.test(line)) return true;
      continue;
    }
    if (!syscall.startsWith(call + "(")) continue;
    pending.delete(tid);
    if (!matches(line)) continue;
    if (/\)\s+= 0$/.test(line)) return true;
    if (tid && line.endsWith("<unfinished ...>")) pending.add(tid);
  }
  return false;
}

// A local SQLite read needs a listener, but it need not open a database socket.
export function networkEvidence(trace, pgweb = false) {
  const lines = trace.split("\n");
  // strace logs each unsuccessful PATH candidate too. Match only the successful exec.
  const binary = pgweb ? "pgweb" : "node";
  const launched = succeeded(
    lines,
    "execve",
    (line) => line.split('execve("')[1]?.split('",')[0].endsWith("/" + binary),
  );
  const port = pgweb ? 8081 : 4983;
  const bound = succeeded(lines, "bind", (line) =>
    line.includes("AF_INET") &&
    line.includes("sin_port=htons(" + port + ")") &&
    line.includes('"127.0.0.1"'));
  const server = [];
  for (const line of lines) {
    if (!line.includes("AF_INET")) continue;
    const call = line.match(/\b(bind|connect|sendto|sendmsg)\(/)?.[1];
    const port = Number(line.match(/\bsin6?_port=htons\((\d+)\)/)?.[1]);
    if (!call || !Number.isInteger(port)) {
      throw new Error("Unreadable network trace");
    }
    const blocked = !/"(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)"/.test(line);
    if (call !== "bind" || blocked) server.push({ call, port, blocked });
  }
  return { launched, bound, server };
}

// Only these two pinned Kit outcomes are conclusive without a vendored UI.
// Keep arbitrary CLI output (including connection strings) out of the receipt.
export const hosted = "https://local.drizzle.studio";
export const announcement = "Drizzle Studio is up and running on " + hosted;
export const unsupported =
  "Error  You can't use 'studio' command with MsSql dialect yet";

export function refusal(engine, output, exit) {
  const lines = output.split(/\r?\n/).map((line) => line.trim()).filter(
    Boolean,
  );
  const message = lines.at(-1);
  if (engine === "mssql") {
    if (exit === 1 && message === unsupported) {
      return { reason: "unsupported-dialect", exit, message };
    }
  } else if (exit === null && message === announcement) {
    return { reason: "hosted-ui", exit, message };
  }
  throw new Error("No recognized Kit Studio diagnostic");
}
