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
// A local SQLite read needs a listener, but it need not open a database socket.
export function networkEvidence(trace) {
  const network = trace.split("\n").filter((l) => l.includes("AF_INET"));
  const binds = network.filter((line) => line.includes("bind("));
  const bound = binds.some((line) =>
    /sin_port=htons\(4983\)/.test(line) &&
    line.includes('"127.0.0.1"') && /= 0$/.test(line)
  );
  const server = network.filter((line) => !line.includes("bind(")).map((
    line,
  ) => ({
    call: line.match(/(connect|sendto|sendmsg)\(/)?.[1],
    blocked: !/"(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)"/.test(line),
  }));
  return { bound, server };
}
