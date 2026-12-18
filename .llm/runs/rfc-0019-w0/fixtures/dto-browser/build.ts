import { strict as assert } from "node:assert";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright";
import { schema } from "./derived.ts";

type Entry = { file: string; imports?: string[]; dynamicImports?: string[] };
const browser = await chromium.launch({ headless: true });
async function build(variant: "control" | "derived" | "emitted") {
  const cwd = await Deno.makeTempDir();
  try {
    await Deno.copyFile("deno.lock", join(cwd, "deno.lock"));
    const config = JSON.parse(await Deno.readTextFile("deno.json"));
    delete config.imports["@database/dto"];
    await Deno.writeTextFile(join(cwd, "deno.json"), JSON.stringify(config));
    for (
      const name of ["main.ts", "vite.config.ts", "Form.tsx", "derived.ts"]
    ) await Deno.copyFile("dto-browser/" + name, join(cwd, name));
    // Control validates the identical fields directly. W0 exercises dto-emit in isolation.
    if (variant === "control") {
      const source = await Deno.readTextFile("dto-browser/Form.tsx");
      assert(source.includes("@database/dto"));
      await Deno.writeTextFile(
        join(cwd, "Form.tsx"),
        source.replace(
          /import .*from ['"]@database\/dto['"];/,
          await Deno.readTextFile("dto-browser/pure.ts"),
        ),
      );
    }
    if (variant === "emitted") {
      const { minLength, maxLength } = schema.shape.name;
      assert.equal(minLength, 2);
      assert.equal(maxLength, 12);
      await Deno.writeTextFile(
        join(cwd, "emitted.ts"),
        `import {z} from 'zod';export const schema=z.object({name:z.string().min(${minLength}).max(${maxLength})});`,
      );
    }
    const cmd = await new Deno.Command(Deno.execPath(), {
      cwd,
      env: { W0_SCHEMA: variant },
      args: ["run", "--frozen", "-A", "npm:vite@7.3.8", "build"],
    }).output();
    if (!cmd.success) throw new Error(new TextDecoder().decode(cmd.stderr));
    const root = join(cwd, "_fresh/client");
    const manifest: Record<string, Entry> = JSON.parse(
      await Deno.readTextFile(join(root, ".vite/manifest.json")),
    );
    const graph: Record<string, string[]> = JSON.parse(
      await Deno.readTextFile(join(root, "client-graph.json")),
    );
    const chunks: Record<string, number> = {};
    const forbidden = new Set<string>();
    const visit = (id: string): void => {
      const entry = manifest[id];
      assert(entry, id);
      if (Object.hasOwn(chunks, entry.file)) return;
      const js = Deno.readFileSync(join(root, entry.file));
      chunks[entry.file] = gzipSync(js, { level: 9 }).length;
      assert(graph[entry.file]?.length);
      for (const mod of graph[entry.file]) {
        if (
          /node:|server|drizzle|policy|postgres|mysql|sql(?:ite)?\b|browser-external/i
            .test(mod)
        ) forbidden.add(mod);
      }
      if (new TextDecoder().decode(js).includes("policy_sentinel")) {
        forbidden.add("policy_sentinel");
      }
      for (
        const child of [...entry.imports ?? [], ...entry.dynamicImports ?? []]
      ) visit(child);
    };
    visit("Form.tsx");
    const module = await import(
      new URL("file://" + join(cwd, "_fresh/server.js")).href
    );
    const server = Deno.serve(
      { hostname: "127.0.0.1", port: 0, onListen() {} },
      module.default.fetch,
    );
    try {
      const page = await browser.newPage();
      const origin = "http://127.0.0.1:" + server.addr.port;
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      const response = await page.goto(origin);
      assert.equal(response?.status(), 200);
      assert.match(await response!.text(), />ssr</);
      await page.getByText("ready", { exact: true }).waitFor({ timeout: 6000 });
      const validation = [];
      for (const value of ["x", "ab", "a".repeat(12), "a".repeat(13)]) {
        await page.locator("input").fill(value);
        validation.push(await page.locator("output").textContent());
      }
      assert.deepEqual(validation, ["invalid", "valid", "valid", "invalid"]);
      assert.deepEqual(errors, []);
      await page.close();
      return {
        variant,
        exit: cmd.code,
        manifest,
        graph,
        chunks,
        forbidden: [...forbidden],
        validation,
        hydrated: true,
        gzip: Object.values(chunks).reduce((a, b) => a + b, 0),
      };
    } finally {
      await server.shutdown();
    }
  } finally {
    await Deno.remove(cwd, { recursive: true });
  }
}
try {
  const control = await build("control");
  const derived = await build("derived");
  const safe = (x: typeof control) =>
    x.gzip - control.gzip <= 15360 && !x.forbidden.length;
  const selected = safe(derived) ? derived : await build("emitted");
  console.log(
    JSON.stringify({
      browser: browser.version(),
      control,
      derived,
      selected,
      delta: selected.gzip - control.gzip,
    }),
  );
  assert(safe(selected));
} finally {
  await browser.close();
}
