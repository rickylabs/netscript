import { useMemo } from 'preact/hooks';
import { DEVELOPMENT, warnInDevelopment } from './environment.ts';

/** Tell a developer about the data of a chart. A build for production leaves out the texts. */
export function useProblems(
  title: string,
  find: () => readonly (string | false | undefined)[],
  data: readonly unknown[],
): void {
  // The constant never changes while a page runs, so the order of the hooks stays the same.
  if (DEVELOPMENT) {
    useMemo(() => {
      for (const problem of find()) if (problem) warnInDevelopment(title, problem);
    }, [title, ...data]);
  }
}
