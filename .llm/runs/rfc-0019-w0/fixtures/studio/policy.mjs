export function offline(uri) {
  const url = new URL(uri);
  return ["data:", "blob:"].includes(url.protocol) ||
    (["http:", "https:", "ws:", "wss:"].includes(url.protocol) &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname));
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
