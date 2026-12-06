/**
 * Pure parser for persisted `frontend.diagnosis.json` / `devtools.diagnosis.json` documents and
 * generated registry `mountId` extraction.
 *
 * @module
 */

import {
  CONTRIBUTION_DIAGNOSIS_STATES,
  type ContributionDiagnosis,
  type ContributionDiagnosisState,
} from '@netscript/devtools-core';
import { compareCodeUnits, isPlainRecord } from '../../../generate/replace-set/replace-set-fs.ts';
import type { AttributedContributionDiagnosis } from '../../../generate/frontend/contracts.ts';
import type { AttributedDevToolsDiagnosis } from '../../../generate/devtools/contracts.ts';
import type { ContributionFamily, PersistedDiagnosisDocument } from './contracts.ts';

const VALID_STATE_SET: ReadonlySet<string> = new Set(CONTRIBUTION_DIAGNOSIS_STATES);

/** Parse and validate a persisted `frontend.diagnosis.json` or `devtools.diagnosis.json` file. */
export function parseDiagnosisDocument(
  raw: string,
  expectedFamily: ContributionFamily,
): PersistedDiagnosisDocument | { readonly error: string } {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    return { error: `invalid JSON (${error instanceof Error ? error.message : String(error)})` };
  }
  if (!isPlainRecord(value) || value.schemaVersion !== 1 || value.family !== expectedFamily) {
    return { error: `expected schemaVersion 1 and family "${expectedFamily}"` };
  }
  if (!Array.isArray(value.diagnoses)) {
    return { error: 'missing diagnoses array' };
  }
  const diagnoses: (AttributedContributionDiagnosis | AttributedDevToolsDiagnosis)[] = [];
  for (const entry of value.diagnoses) {
    const parsed = parseAttributedDiagnosis(entry);
    if (!parsed) return { error: 'contains a malformed diagnosis entry' };
    diagnoses.push(parsed);
  }
  const warnings = Array.isArray(value.warnings) &&
      value.warnings.every((entry): entry is string => typeof entry === 'string')
    ? value.warnings
    : [];
  return { schemaVersion: 1, family: expectedFamily, diagnoses, warnings };
}

/** Extract `mountId` strings recorded in a generated `frontend.registry.ts` or `devtools.registry.ts`. */
export function extractRegistryMountIds(source: string): readonly string[] {
  const ids = new Set<string>();
  for (const match of source.matchAll(/"mountId"\s*:\s*"([^"]+)"/g)) {
    if (match[1]) ids.add(match[1]);
  }
  for (const match of source.matchAll(/\bmountId:\s*"([^"]+)"/g)) {
    if (match[1]) ids.add(match[1]);
  }
  return [...ids].sort(compareCodeUnits);
}

function parseAttributedDiagnosis(
  entry: unknown,
): AttributedContributionDiagnosis | undefined {
  if (!isPlainRecord(entry)) return undefined;
  if (
    typeof entry.installationId !== 'string' ||
    typeof entry.mountId !== 'string' ||
    typeof entry.packageName !== 'string'
  ) return undefined;
  const diagnosis = parseDiagnosisPayload(entry.diagnosis);
  if (!diagnosis) return undefined;
  return {
    installationId: entry.installationId,
    mountId: entry.mountId,
    packageName: entry.packageName,
    ...(typeof entry.fullyQualifiedId === 'string'
      ? { fullyQualifiedId: entry.fullyQualifiedId }
      : {}),
    diagnosis,
  };
}

function parseDiagnosisPayload(value: unknown): ContributionDiagnosis | undefined {
  if (
    !isPlainRecord(value) || typeof value.state !== 'string' || !VALID_STATE_SET.has(value.state)
  ) {
    return undefined;
  }
  const state = value.state as ContributionDiagnosisState;
  switch (state) {
    case 'unknown-zone':
    case 'known-but-unmounted':
      return typeof value.zone === 'string' ? { state, zone: value.zone } : undefined;
    case 'capacity-rejected':
      return typeof value.zone === 'string' &&
          typeof value.fullyQualifiedId === 'string' &&
          (value.limit === 'zone-capacity' || value.limit === 'plugin-limit') &&
          typeof value.capacity === 'number' &&
          Array.isArray(value.winners) &&
          value.winners.every((winner): winner is string => typeof winner === 'string')
        ? {
          state,
          zone: value.zone,
          fullyQualifiedId: value.fullyQualifiedId,
          limit: value.limit,
          capacity: value.capacity,
          winners: value.winners,
        }
        : undefined;
    case 'window-mismatch':
      return typeof value.family === 'string' &&
          typeof value.declaredMajor === 'number' &&
          Array.isArray(value.hostMajors) &&
          value.hostMajors.every((major): major is number => typeof major === 'number')
        ? {
          state,
          family: value.family,
          declaredMajor: value.declaredMajor,
          hostMajors: value.hostMajors,
        }
        : undefined;
    case 'load-failure':
      return typeof value.message === 'string'
        ? {
          state,
          ...(typeof value.fullyQualifiedId === 'string'
            ? { fullyQualifiedId: value.fullyQualifiedId }
            : {}),
          ...(typeof value.module === 'string' ? { module: value.module } : {}),
          message: value.message,
        }
        : undefined;
    case 'zone-contract-mismatch':
      return typeof value.zone === 'string' &&
          typeof value.zoneName === 'string' &&
          typeof value.declaredVersion === 'number' &&
          Array.isArray(value.servedVersions) &&
          value.servedVersions.every((version): version is number => typeof version === 'number')
        ? {
          state,
          zone: value.zone,
          zoneName: value.zoneName,
          declaredVersion: value.declaredVersion,
          servedVersions: value.servedVersions,
        }
        : undefined;
  }
}
