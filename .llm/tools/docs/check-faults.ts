/**
 * Trigger the faults of the hard questions in a real project and compare the recorded output.
 *
 * Usage: deno task docs:faults [<fault> ...] [--write]
 *
 * Exit codes: 0 = every output is as recorded; 1 = an output differs; 2 = wrong usage.
 */
import { stripVTControlCharacters } from 'node:util';
import { join } from '@std/path';
import {
  copyFiles,
  createExampleWorkspace,
  type ExampleWorkspace,
  listFiles,
  REPO_ROOT,
} from './example-workspace.ts';

export const FAULTS_DIR: string = join(REPO_ROOT, 'packages/mcp/benchmarks/faults');

/** Replace everything that differs between two computers or two runs. */
export function normalizeOutput(
  text: string,
  project: string,
  home: string | undefined = Deno.env.get('HOME'),
): string {
  let out = stripVTControlCharacters(text).replaceAll('file://', '');
  // The project is inside the repository, and both can be inside the home folder.
  for (
    const [path, word] of [[project, '<project>'], [REPO_ROOT, '<repository>'], [home, '<home>']]
  ) {
    if (path) out = out.replaceAll(path, word!);
  }
  return out
    .replace(/\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)?/g, '<time>')
    .replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '<id>')
    .replace(/\(os error \d+\)/g, '(os error <errno>)')
    // The line of source code that Deno prints above its marker.
    .replace(/^.*\n\s*\^+$/gm, '')
    .split('\n')
    // Stack frames and the notes of Deno about the workspace change with unrelated files.
    .filter((line) =>
      line.trim() &&
      // Plugin doctor also lists successful registry checks for unrelated plugins.
      !line.startsWith(
        'workspace\thealthy\tGenerator-selected runtime registry matches source\t',
      ) &&
      !/^\s+at |^\s*[╭│╰]|"minimumDependencyAge"|^(?:Initialize|Download|Check|Task) /.test(line)
    )
    .map((line) => line.trimEnd())
    .join('\n')
    .trim() + '\n';
}

/** Trigger one fault, then put the project back as it was. */
export async function triggerFault(name: string, workspace: ExampleWorkspace): Promise<string> {
  const folder = join(FAULTS_DIR, name);
  const changes = join(folder, 'project');
  const before = new Map<string, Uint8Array<ArrayBuffer> | null>();
  for (const file of await listFiles(changes)) {
    before.set(
      file,
      await Deno.readFile(join(workspace.root, file)).catch((error) => {
        if (error instanceof Deno.errors.NotFound) return null;
        throw error;
      }),
    );
  }
  try {
    await copyFiles(changes, workspace.root);
    const script = await Deno.readTextFile(join(folder, 'trigger.sh'));
    const { code, text } = await workspace.shell(script, { isolated: true });
    return `${normalizeOutput(text, workspace.root)}exit ${code}\n`;
  } finally {
    for (const [file, content] of before) {
      const path = join(workspace.root, file);
      if (content) await Deno.writeFile(path, content);
      else await Deno.remove(path);
    }
  }
}

/** Names of the fault folders. */
export async function faultNames(): Promise<string[]> {
  const names: string[] = [];
  for await (const entry of Deno.readDir(FAULTS_DIR)) if (entry.isDirectory) names.push(entry.name);
  return names.sort();
}

async function main(args: readonly string[]): Promise<number> {
  const write = args.includes('--write');
  const asked = args.filter((arg) => arg !== '--write' && arg !== '--');
  const names = await faultNames();
  const unknown = asked.find((name) => !names.includes(name));
  if (unknown) {
    console.error(`Unknown fault "${unknown}". Use one of: ${names.join(', ')}.`);
    return 2;
  }
  const workspace = await createExampleWorkspace();
  let failures = 0;
  try {
    for (const name of asked.length ? asked : names) {
      const file = join(FAULTS_DIR, name, 'output.txt');
      const actual = await triggerFault(name, workspace);
      if (write) {
        await Deno.writeTextFile(file, actual);
        console.log(`${name}: recorded`);
        continue;
      }
      const expected = await Deno.readTextFile(file);
      if (actual === expected) {
        console.log(`${name}: as recorded`);
        continue;
      }
      failures++;
      console.error(
        `packages/mcp/benchmarks/faults/${name}/output.txt differs. A release may have repaired the ` +
          `fault, or its message changed.\nRecorded:\n${expected}\nNow:\n${actual}`,
      );
    }
  } finally {
    await workspace.remove();
  }
  return failures ? 1 : 0;
}

if (import.meta.main) Deno.exit(await main(Deno.args));
