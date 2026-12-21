import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";

const types = new Map([
  [".js", "text/javascript"],
  [".mjs", "text/javascript"],
  [".css", "text/css"],
  [".html", "text/html"],
  [".wasm", "application/wasm"],
  [".json", "application/json"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
]);
export function contentType(name) {
  return types.get(extname(name).toLowerCase()) ?? "application/octet-stream";
}

export const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

// Serve the same bytes that were hashed, including scripts loaded after navigation.
export function studioAssets(root) {
  const files = new Map();
  function visit(prefix) {
    const entries = readdirSync(join(root, prefix), { withFileTypes: true });
    for (const entry of entries) {
      const name = prefix + "/" + entry.name;
      if (entry.isDirectory()) visit(name);
      else if (entry.isFile()) files.set(name, readFileSync(join(root, name)));
      else throw new Error("Studio assets must be regular files");
    }
  }
  visit("");
  if (!files.has("/index.html")) {
    throw new Error("Missing offline Studio index");
  }
  const manifest = [...files.keys()].sort().map((
    name,
  ) => [name, hash(files.get(name))]);
  return { files, digest: hash(JSON.stringify(manifest)) };
}

// A malformed or unreadable vendor tree is a fixture error. Only an absent
// directory and a verified Kit distribution allow the hosted-UI probe.
export function distribution(root, kit) {
  const entry = lstatSync(root, { throwIfNoEntry: false });
  if (entry) {
    if (!entry.isDirectory()) throw new Error("Invalid Studio asset root");
    return { assets: studioAssets(root) };
  }
  const version =
    JSON.parse(readFileSync(join(kit, "package.json"), "utf8")).version;
  const files = readdirSync(kit, { recursive: true });
  const html = files.filter((path) => /\.html?$/i.test(path));
  if (version !== "1.0.0-rc.6" || !files.includes("bin.js") || html.length) {
    throw new Error("Review the installed Studio distribution");
  }
  return { assets: null, kit: { version, html } };
}
