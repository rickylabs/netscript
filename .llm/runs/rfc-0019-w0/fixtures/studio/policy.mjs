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
// strace -f can print the address and the result on separate lines. Only
// the thread that started this loopback bind can confirm that it succeeded.
function listenerBound(lines) {
  const pending = new Set();
  for (const line of lines) {
    const tid = /^\s*(\d+)\s+/.exec(line)?.[1];
    if (line.includes("<... bind resumed>")) {
      if (pending.delete(tid) && /\)\s+= 0$/.test(line)) return true;
      continue;
    }
    if (!line.includes("bind(")) continue;
    pending.delete(tid);
    if (
      !line.includes("AF_INET") || !line.includes("sin_port=htons(4983)") ||
      !line.includes('"127.0.0.1"')
    ) continue;
    if (/\)\s+= 0$/.test(line)) return true;
    if (tid && line.endsWith("<unfinished ...>")) pending.add(tid);
  }
  return false;
}

// A local SQLite read needs a listener, but it need not open a database socket.
export function networkEvidence(trace) {
  const lines = trace.split("\n");
  const bound = listenerBound(lines);
  const network = lines.filter((l) => l.includes("AF_INET"));
  const server = network.filter((line) => !line.includes("bind(")).map((
    line,
  ) => ({
    call: line.match(/(connect|sendto|sendmsg)\(/)?.[1],
    blocked: !/"(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)"/.test(line),
  }));
  return { bound, server };
}
