// Disposable Linux x64 cluster. Never consult PGHOST, a service DB or the benchmark rig.
import { initdb, pg_ctl, postgres } from "@embedded-postgres/linux-x64";
import { createPool } from "drizzle-orm/postgres";
import { dirname, join } from "node:path";
import { strict as assert } from "node:assert";

export async function cluster<T>(
  run: (url: (user: string) => string) => Promise<T>,
): Promise<T> {
  const dir = await Deno.makeTempDir({ prefix: "w0-" });
  const data = join(dir, "data");
  const password = crypto.randomUUID();
  const lib = join(dir, "lib");
  const native = dirname(dirname(postgres));
  await Deno.mkdir(lib);
  // npm omits symlinks. Supply SONAME links privately without a package postinstall.
  for (
    const { source, target } of JSON.parse(
      await Deno.readTextFile(join(native, "pg-symlinks.json")),
    )
  ) {
    if (/^native\/lib\/[^/]+$/.test(target)) {
      await Deno.symlink(
        join(dirname(native), source),
        join(lib, target.slice(11)),
      );
    }
  }
  const command = async (exe: string, ...args: string[]) => {
    const p = await new Deno.Command(exe, {
      args,
      env: { LD_LIBRARY_PATH: lib + ":" + join(native, "lib"), LC_ALL: "C" },
      stdout: "piped",
      stderr: "piped",
    }).output();
    if (!p.success) throw new Error(new TextDecoder().decode(p.stderr));
  };
  let started = false;
  try {
    await Deno.writeTextFile(join(dir, "pw"), password, { mode: 0o600 });
    await command(
      initdb,
      "-D",
      data,
      "-U",
      "postgres",
      "--encoding=UTF8",
      "--no-locale",
      "--auth=scram-sha-256",
      "--pwfile=" + join(dir, "pw"),
    );
    const bind = Deno.listen({ hostname: "127.0.0.1", port: 0 });
    const port = bind.addr.port;
    bind.close();
    await command(
      pg_ctl,
      "-D",
      data,
      "-l",
      join(dir, "pg.log"),
      "-o",
      `-h 127.0.0.1 -p ${port} -k '' -c shared_buffers=8MB -c max_connections=12 -c wal_level=logical`,
      "-w",
      "start",
    );
    started = true;
    const url = (user: string) =>
      `postgresql://${user}:${password}@127.0.0.1:${port}/postgres?sslmode=disable`;
    const pool = createPool({ url: url("postgres"), max: 1 });
    try {
      const version = await pool.query("show server_version_num");
      assert.equal(Number(Object.values(version.rows[0])[0]), 180006);
      const sql = await Deno.readTextFile(
        new URL("./effect/three-principal.sql", import.meta.url),
      );
      for (
        const statement of sql.trim().split(/;\s*(?:\n|$)/).filter(Boolean)
      ) {
        await pool.query(statement.replaceAll("{secret}", password));
      }
    } finally {
      await pool.end();
    }
    return await run(url);
  } finally {
    if (started) await command(pg_ctl, "-D", data, "-m", "fast", "-w", "stop");
    await Deno.remove(dir, { recursive: true });
  }
}
