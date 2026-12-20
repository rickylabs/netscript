/** Validate parsed coverage rows against baseline manifests, ownership digests, and targets. */
import { computeSourceGroupSha256, computeSourcesSha256 } from './sources.ts';
import { isValidCoverageTarget } from './targets.ts';
import {
  BASELINE_COMMIT,
  type CoverageBaselineManifest,
  type CoverageProblem,
  type CoverageTargetKind,
  type CoverageValidationResult,
  type KnownTargets,
  MAX_GROUP,
} from './types.ts';

const VALID_KINDS = new Set<string>(['page', 'reference', 'merged', 'dropped']);

/** Find the 1-based line number of a `"source": "<value>"` field in a JSON file. */
export function findSourceLine(rawJson: string, source: string): number {
  const needle = `"source": ${JSON.stringify(source)}`;
  const lines = rawJson.split('\n');
  const index = lines.findIndex((line) => line.includes(needle));
  return index >= 0 ? index + 1 : 1;
}

/** Find the 1-based line number of the Nth top-level object element in a JSON array. */
function findRowLine(rawJson: string, rowIndex: number): number {
  const lines = rawJson.split('\n');
  let seen = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s{2}\{/.test(lines[i]!)) {
      seen++;
      if (seen === rowIndex) return i + 1;
    }
  }
  return 1;
}

/** Validate parsed coverage rows against baseline manifest (or Git sources), known targets, and group. */
export async function validateCoverageRows(options: {
  readonly rows: readonly unknown[];
  readonly rawJson: string;
  readonly file: string;
  readonly knownTargets: KnownTargets;
  readonly baselineSources?: readonly string[];
  readonly baselineManifest?: CoverageBaselineManifest;
  readonly group?: number;
  readonly commit?: string;
}): Promise<CoverageValidationResult> {
  const {
    rows,
    rawJson,
    file,
    knownTargets,
    baselineSources,
    baselineManifest,
    group,
    commit = baselineManifest?.commit ?? BASELINE_COMMIT,
  } = options;
  const problems: CoverageProblem[] = [];
  const baselineSet = baselineSources ? new Set(baselineSources) : undefined;
  const seenSources = new Set<string>();
  const validPairs: Array<{ source: string; group: number }> = [];
  let mappedCount = 0;

  for (let i = 0; i < rows.length; i++) {
    const raw = rows[i];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      problems.push({
        file,
        line: findRowLine(rawJson, i),
        message: `Row ${i} has value ${
          JSON.stringify(raw)
        }. Write an object with "source" and "group".`,
      });
      continue;
    }
    const row = raw as Record<string, unknown>;
    const source = typeof row.source === 'string' ? row.source : '';
    const line = source ? findSourceLine(rawJson, source) : findRowLine(rawJson, i);

    if (!source) {
      problems.push({
        file,
        line,
        message: `Row ${i} has source ${
          JSON.stringify(row.source)
        }. Set "source" to a baseline path under docs/site/.`,
      });
      continue;
    }
    if (seenSources.has(source)) {
      problems.push({
        file,
        line,
        message: `The source "${source}" appears more than once. Remove the duplicate row.`,
      });
      continue;
    }
    seenSources.add(source);

    if (baselineSet && !baselineSet.has(source)) {
      problems.push({
        file,
        line,
        message:
          `The source "${source}" is not in docs/site/ at baseline commit ${commit}. Remove this row or restore it from Git.`,
      });
    }

    const validGroup = typeof row.group === 'number' && Number.isInteger(row.group) &&
      row.group >= 0 && row.group <= MAX_GROUP;
    if (!validGroup) {
      problems.push({
        file,
        line,
        message: `The row "${source}" has group ${
          JSON.stringify(row.group)
        }. Use an integer from 0 to ${MAX_GROUP}.`,
      });
    } else {
      validPairs.push({ source, group: row.group as number });
    }

    if (row.renderedAnchors !== undefined) {
      if (
        !Array.isArray(row.renderedAnchors) ||
        row.renderedAnchors.length === 0 ||
        !row.renderedAnchors.every((a) => typeof a === 'string' && a.trim().length > 0)
      ) {
        problems.push({
          file,
          line,
          message:
            `The row "${source}" has invalid "renderedAnchors". Provide a non-empty list of anchor IDs.`,
        });
      }
    }

    const to = row.to;
    if (to !== undefined) {
      if (typeof to !== 'string' || !VALID_KINDS.has(to)) {
        problems.push({
          file,
          line,
          message: `The row "${source}" has "to" set to ${
            JSON.stringify(to)
          }. Use "page", "reference", "merged" or "dropped".`,
        });
      } else {
        mappedCount++;
        const kind = to as CoverageTargetKind;
        if (kind === 'dropped') {
          if (row.target !== undefined) {
            problems.push({
              file,
              line,
              message: `The dropped row "${source}" has target ${
                JSON.stringify(row.target)
              }. Remove "target" when "to" is "dropped".`,
            });
          }
          if (typeof row.reason !== 'string' || !row.reason.trim()) {
            problems.push({
              file,
              line,
              message: `The dropped row "${source}" has reason ${
                JSON.stringify(row.reason)
              }. Add a non-empty "reason" explaining why the content is dropped.`,
            });
          }
        } else {
          if (typeof row.target !== 'string' || !row.target.trim()) {
            problems.push({
              file,
              line,
              message: `The row "${source}" has "to" set to "${kind}" with target ${
                JSON.stringify(row.target)
              }. Set "target" to a planned page address or exported reference module.`,
            });
          } else if (!isValidCoverageTarget(row.target, kind, knownTargets)) {
            problems.push({
              file,
              line,
              message: `The row "${source}" points to unknown target "${row.target}". ` +
                'Use a written or planned route, a real starter or registry component, or an exported workspace module or CLI command.',
            });
          }
        }
      }
    } else {
      if (row.target !== undefined || row.reason !== undefined) {
        problems.push({
          file,
          line,
          message:
            `The row "${source}" sets "target" or "reason" without "to". Add "to" ("page", "reference", "merged" or "dropped") or remove the extra field.`,
        });
      }
      if (group !== undefined && row.group === group) {
        problems.push({
          file,
          line,
          message: `The group ${group} row "${source}" has no "to" mapping. ` +
            'Assign "to" and "target" (or "dropped" with a "reason") before closing the group.',
        });
      }
    }
  }

  if (baselineSources) {
    for (const source of baselineSources) {
      if (!seenSources.has(source)) {
        problems.push({
          file,
          line: 1,
          message: `The baseline source "${source}" is missing from ${file}. ` +
            'Restore the missing row without overwriting existing mappings.',
        });
      }
    }
  }

  const sourcesSha256 = await computeSourcesSha256([...seenSources]);
  const sourceGroupSha256 = await computeSourceGroupSha256(validPairs);

  if (baselineManifest) {
    if (seenSources.size !== baselineManifest.rows) {
      problems.push({
        file,
        line: 1,
        message:
          `Found ${seenSources.size} unique coverage sources, expected ${baselineManifest.rows} ` +
          `from docs/content/_data/baseline.json. Restore missing or remove extra rows without overwriting approved mappings.`,
      });
    }
    if (sourcesSha256 !== baselineManifest.sourcesSha256) {
      problems.push({
        file,
        line: 1,
        message: `Coverage source inventory digest "${sourcesSha256}" differs from baseline.json ` +
          `"${baselineManifest.sourcesSha256}". Run "deno task docs:coverage --verify-git" to pinpoint changed sources.`,
      });
    }
    if (sourceGroupSha256 !== baselineManifest.sourceGroupSha256) {
      problems.push({
        file,
        line: 1,
        message: `Coverage (source, group) ownership digest "${sourceGroupSha256}" differs from ` +
          `baseline.json "${baselineManifest.sourceGroupSha256}". Reassigning a row to another group requires updating the reviewed checksum in docs/content/_data/baseline.json.`,
      });
    }
  }

  return {
    ok: problems.length === 0,
    commit,
    rowCount: rows.length,
    baselineCount: baselineSources?.length ?? baselineManifest?.rows ?? rows.length,
    ...(group !== undefined ? { group } : {}),
    mappedCount,
    sourcesSha256,
    sourceGroupSha256,
    problems,
  };
}
