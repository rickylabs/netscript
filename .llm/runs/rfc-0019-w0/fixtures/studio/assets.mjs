import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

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
