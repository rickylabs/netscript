import { createHash } from 'node:crypto';
import type { PrismaSourceFile } from './source.ts';

/** Name of the record in the database workspace of the files that a run still has to remove. */
export const PRISMA_CLEANUP_FILE = 'prisma-cleanup.json';
const NOTE = 'netscript db adopt still has to remove these files. Run it again to finish.';

/** One converted file, and the hash of the text that was converted. */
export interface RecordedFile {
  readonly file: string;
  readonly sha256: string;
}

export const contentHash = (content: string): string =>
  createHash('sha256').update(content).digest('hex');

/**
 * Write the record of the files that `netscript db adopt` removes.
 *
 * The command saves it in the database workspace as {@linkcode PRISMA_CLEANUP_FILE} before it
 * removes the first file. {@linkcode readPrismaSource} reads it again, so that a second run can finish.
 *
 * @param files Converted files.
 * @returns Text of the record.
 */
export function describePrismaCleanup(files: readonly PrismaSourceFile[]): string {
  const converted = files.map(({ file, content }) => ({ file, sha256: contentHash(content) }));
  return `${JSON.stringify({ note: NOTE, converted }, null, 2)}\n`;
}

const isRecordedFile = (value: unknown): value is RecordedFile => {
  const { file, sha256 } = (value ?? {}) as Partial<Record<keyof RecordedFile, unknown>>;
  return typeof file === 'string' && file.endsWith('.prisma') &&
    !file.startsWith('/') && !/\\|^[a-z]:/i.test(file) &&
    file.split('/').every((part) => part !== '' && part !== '.' && part !== '..') &&
    typeof sha256 === 'string' && /^[0-9a-f]{64}$/.test(sha256);
};

/** Read the text of a record, or `undefined` when a run of the command did not write it. */
export function parseCleanupRecord(content: string): readonly RecordedFile[] | undefined {
  try {
    const { converted } = JSON.parse(content) as { readonly converted?: unknown };
    return Array.isArray(converted) && converted.every(isRecordedFile) ? converted : undefined;
  } catch {
    return undefined;
  }
}
