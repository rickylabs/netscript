import { deriveFrontendHandshakes } from '../../../application/plugin/frontend-handshake-derivation.ts';

const PROBE_RESULT_PREFIX = 'NETSCRIPT_FRONTEND_HANDSHAKE_PROBE=';
const PROBE_SCHEMA_VERSION = 1;
const moduleSpecifier = Deno.args[0];

if (!moduleSpecifier) {
  await writeResult({ status: 'failed', message: 'No module specifier was provided.' });
  Deno.exit(70);
}

let imported: unknown;
try {
  imported = await import(moduleSpecifier);
} catch (error) {
  await writeResult({
    status: 'failed',
    message: `Import failed: ${error instanceof Error ? error.message : String(error)}`,
  });
  Deno.exit(71);
}

const derived = deriveFrontendHandshakes(imported);
if (!derived.ok) {
  await writeResult({ status: 'failed', message: derived.message });
  Deno.exit(72);
}
await writeResult({ status: 'derived', handshakes: derived.handshakes });
Deno.exit(0);

async function writeResult(result: Readonly<Record<string, unknown>>): Promise<void> {
  const line = `${PROBE_RESULT_PREFIX}${
    JSON.stringify({ schemaVersion: PROBE_SCHEMA_VERSION, ...result })
  }\n`;
  await Deno.stdout.write(new TextEncoder().encode(line));
}
