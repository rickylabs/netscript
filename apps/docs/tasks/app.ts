import { fromFileUrl, join } from '@std/path';
import { readReference, type ReferenceResult } from '../reference/read-reference.ts';
import { REPO_ROOT } from './options.ts';

export const APP_ROOT: string = fromFileUrl(new URL('..', import.meta.url));
export const GENERATED_DIR: string = join(APP_ROOT, '.generated');

export function readRecords(): Promise<ReferenceResult> {
  return readReference(REPO_ROOT, join(GENERATED_DIR, 'reference'));
}
