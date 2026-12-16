import { fresh } from "@fresh/plugin-vite";
import type { Plugin, UserConfig } from "vite";
import { resolve } from "node:path";
const graph: Plugin = {
  name: "receipt",
  generateBundle(_, bundle) {
    if (this.environment.name !== "client") return;
    const chunks = Object.values(bundle).filter((x) => x.type === "chunk");
    const modules = Object.fromEntries(
      chunks.map(
        (chunk) => [
          chunk.fileName,
          Object.keys(chunk.modules).map((id) =>
            id.replaceAll(Deno.cwd(), ".").replace(
              /^.*\/node_modules\//,
              "npm/",
            )
          ),
        ],
      ),
    );
    this.emitFile({
      type: "asset",
      fileName: "client-graph.json",
      source: JSON.stringify(modules),
    });
  },
};
const config: UserConfig = {
  root: import.meta.dirname,
  resolve: {
    alias: {
      "@database/dto": resolve(
        import.meta.dirname!,
        Deno.env.get("W0_SCHEMA")! + ".ts",
      ),
    },
  },
  plugins: [fresh({ islandSpecifiers: ["./Form.tsx"] }), graph],
};
export default config;
