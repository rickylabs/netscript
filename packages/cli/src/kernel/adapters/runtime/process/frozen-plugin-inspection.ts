import { parse as parseJsonc } from '@std/jsonc';
import { isAbsolute, parse, relative, resolve } from '@std/path';
import { tmpdir } from 'node:os';
import type { ProcessPort } from '../../../ports/process-port.ts';
import { readInspectionFile } from '../../service/generated-surface-reader.ts';

/**
 * The consumer lock as the authored project configuration selects it.
 *
 * - `present`: the selected lock file exists; its bounded, unlinked bytes.
 * - `absent`: the configuration selects a lock file that does not exist yet.
 * - `disabled`: the configuration sets `"lock": false`.
 * - `unconfigured`: the project has neither `deno.json` nor `deno.jsonc`.
 */
export type ConsumerInspectionLock =
  | { readonly status: 'present'; readonly bytes: Uint8Array }
  | { readonly status: 'absent' }
  | { readonly status: 'disabled' }
  | { readonly status: 'unconfigured' };

const PROJECT_CONFIG_FILES = ['deno.json', 'deno.jsonc'] as const;

/**
 * Read the consumer lock without changing its resolution or installation.
 *
 * The configuration is `deno.json`, or `deno.jsonc` when there is no `deno.json`, as Deno selects
 * it. A linked configuration or lock path, an invalid configuration, and any other I/O failure
 * throw: only a lock that does not exist reads as `absent`.
 */
export async function readConsumerInspectionLock(root: string): Promise<ConsumerInspectionLock> {
  let configBytes: Uint8Array | undefined;
  for (const name of PROJECT_CONFIG_FILES) {
    configBytes = await readInspectionFile(root, name);
    if (configBytes) break;
  }
  if (!configBytes) return { status: 'unconfigured' };
  const config = parseJsonc(new TextDecoder().decode(configBytes));
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('Invalid authored project configuration.');
  }
  const configured = Reflect.get(config, 'lock');
  if (
    configured !== undefined && typeof configured !== 'boolean' && typeof configured !== 'string' &&
    (configured === null || typeof configured !== 'object' || Array.isArray(configured))
  ) throw new Error('Invalid authored lock configuration.');
  if (
    configured && typeof configured === 'object' && !Array.isArray(configured) &&
    configured.path !== undefined && typeof configured.path !== 'string'
  ) throw new Error('Invalid authored lock path.');
  if (configured === false) return { status: 'disabled' };
  const path = typeof configured === 'string'
    ? configured
    : configured && typeof configured === 'object' && !Array.isArray(configured) &&
        typeof configured.path === 'string'
    ? configured.path
    : 'deno.lock';
  const lockPath = resolve(root, path);
  const readerRoot = isAbsolute(relative(root, lockPath)) ? parse(lockPath).root : root;
  const bytes = await readInspectionFile(
    readerRoot,
    relative(readerRoot, lockPath).replaceAll('\\', '/'),
  );
  return bytes ? { status: 'present', bytes } : { status: 'absent' };
}

/** Read the consumer's bounded, unlinked lock bytes, failing when there is no usable lock. */
export async function requireConsumerInspectionLock(root: string): Promise<Uint8Array> {
  const lock = await readConsumerInspectionLock(root);
  switch (lock.status) {
    case 'present':
      return lock.bytes;
    case 'unconfigured':
      throw new Error('Missing authored project configuration.');
    case 'disabled':
      throw new Error(
        'Plugin inspection requires a project lock; run generate plugins to prepare it.',
      );
    case 'absent':
      throw new Error('Missing consumer lock; run generate plugins to prepare it.');
  }
}

/** Inspect using a frozen scratch copy of the consumer lock, with no project package installs. */
export function frozenPluginInspection(process: ProcessPort): ProcessPort {
  return {
    async exec(_command, args, options) {
      const root = options?.cwd;
      if (!root) throw new Error('Plugin inspection requires a project root.');
      const bytes = await requireConsumerInspectionLock(root);
      const temporaryDirectory = resolve(tmpdir());
      return await process.exec('deno', [
        'run',
        '--no-config',
        '--frozen',
        '--node-modules-dir=none',
        '--no-prompt',
        '--allow-read',
        `--allow-write=${temporaryDirectory}`,
        `--deny-write=${root}`,
        '--allow-run=deno',
        '--deny-env',
        '--deny-net',
        new URL('./frozen-plugin-inspection-child.ts', import.meta.url).href,
        temporaryDirectory,
      ], {
        ...options,
        stdin: JSON.stringify({ args, root, lock: new TextDecoder().decode(bytes) }),
      });
    },
  };
}
