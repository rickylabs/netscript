/**
 * Pure formatting helpers for contribution taxonomy diagnoses and frontend doctor checks.
 *
 * Every formatted check prints the verbatim taxonomy label from `CONTRIBUTION_DIAGNOSIS_LABELS`
 * and attributes the finding by host-assigned `mountId`.
 *
 * @module
 */

import { CONTRIBUTION_DIAGNOSIS_CLASS, type ContributionDiagnosis } from '@netscript/devtools-core';
import type { DoctorCheck } from '@netscript/plugin/cli';
import type { AttributedMissingExport } from '../../../generate/replace-set/contracts.ts';
import type { AttributedContributionDiagnosis } from '../../../generate/frontend/contracts.ts';
import type { AttributedDevToolsDiagnosis } from '../../../generate/devtools/contracts.ts';
import {
  type ContainmentFinding,
  CONTRIBUTION_DIAGNOSIS_LABELS,
  type ContributionFamily,
} from './contracts.ts';

const REMEDIATE_GENERATE = 'Run: netscript generate plugins';
const REMEDIATE_UPDATE = 'Run: netscript plugin update';

/** Prefix for doctor check names in one contribution family. */
export function familyCheckPrefix(family: ContributionFamily): 'frontend' | 'devtools' {
  return family === 'app' ? 'frontend' : 'devtools';
}

/**
 * Format one attributed diagnosis entry into a binary `DoctorCheck` row.
 *
 * Informational diagnoses (`known-but-unmounted`) report `ok: true` (never quarantine); all other
 * states report `ok: false`.
 */
export function formatContributionDiagnosis(
  family: ContributionFamily,
  entry: AttributedContributionDiagnosis | AttributedDevToolsDiagnosis,
): DoctorCheck {
  const prefix = familyCheckPrefix(family);
  const diagnosis = entry.diagnosis;
  const label = CONTRIBUTION_DIAGNOSIS_LABELS[diagnosis.state];
  const diagnosisClass = CONTRIBUTION_DIAGNOSIS_CLASS[diagnosis.state];
  const mountId = entry.mountId || entry.installationId || 'unknown';
  const subject = formatSubject(mountId, entry.fullyQualifiedId);
  const familyLabel = family === 'app' ? 'app frontend' : 'devtools';

  return {
    name: `${prefix}:contribution:${diagnosis.state}`,
    ok: diagnosisClass === 'info',
    message: formatDiagnosisMessage(label, subject, familyLabel, diagnosis),
  };
}

/** Format one missing package export-map entry as a failing `DoctorCheck`. */
export function formatMissingExportCheck(
  family: ContributionFamily,
  missing: AttributedMissingExport,
): DoctorCheck {
  const prefix = familyCheckPrefix(family);
  const subject = formatSubject(missing.mountId, missing.fullyQualifiedId);
  return {
    name: `${prefix}:export-map`,
    ok: false,
    message: `missing export map entry for ${subject} (${missing.moduleRef}): ${missing.message}`,
  };
}

/** Format a failed out-of-process handshake or module load as `load-failure quarantine`. */
export function formatHandshakeLoadFailureCheck(options: {
  readonly family?: ContributionFamily;
  readonly mountId: string;
  readonly packageName?: string;
  readonly exportPath?: string;
  readonly reason: string;
}): DoctorCheck {
  const label = CONTRIBUTION_DIAGNOSIS_LABELS['load-failure'];
  const prefix = familyCheckPrefix(options.family ?? 'app');
  const pkg = options.packageName ? ` (${options.packageName})` : '';
  const exp = options.exportPath ? ` [export ${options.exportPath}]` : '';
  return {
    name: `${prefix}:contribution:load-failure`,
    ok: false,
    message: `${label}: mountId "${options.mountId}"${pkg}${exp} handshake failed: ${
      ensureSentence(options.reason)
    } ${REMEDIATE_GENERATE}`,
  };
}

/** Format a pointer or manifest validation failure as a failing `DoctorCheck`. */
export function formatPointerProblemCheck(options: {
  readonly subject: string;
  readonly kind: 'invalid-manifest' | 'invalid-pointer' | 'invalid-installation';
  readonly message: string;
  readonly issues: readonly string[];
}): DoctorCheck {
  const detail = [options.message, ...options.issues].filter((part) => part.length > 0).join(' ');
  const isContainment = looksLikeContainmentIssue(detail);
  return {
    name: isContainment ? 'contributions:containment' : `frontend:${options.kind}`,
    ok: false,
    message: isContainment
      ? `path containment violation for mountId "${options.subject}": ${detail}`
      : `mountId "${options.subject}": ${detail}`,
  };
}

/** Format a path containment violation into a failing `DoctorCheck`. */
export function formatContainmentCheck(finding: ContainmentFinding): DoctorCheck {
  return {
    name: 'contributions:containment',
    ok: false,
    message:
      `path containment violation for "${finding.subject}" (${finding.target}): ${finding.message}`,
  };
}

/** Format a healthy contribution summary for one installed `mountId`. */
export function formatHealthyMountCheck(options: {
  readonly family: ContributionFamily;
  readonly mountId: string;
  readonly packageName: string;
  readonly contributionCount: number;
  readonly handshake: string;
}): DoctorCheck {
  const prefix = familyCheckPrefix(options.family);
  return {
    name: `${prefix}:contributions`,
    ok: true,
    message:
      `mountId "${options.mountId}" (${options.packageName}): ${options.contributionCount} contribution(s) valid; handshake ${options.handshake} accepted.`,
  };
}

/** Format a stale or orphaned generated-output finding (read-only; never repairs). */
export function formatGeneratedOutputCheck(options: {
  readonly family: ContributionFamily;
  readonly kind: 'orphan' | 'stale' | 'staging-residue' | 'invalid-diagnosis-file';
  readonly detail: string;
}): DoctorCheck {
  const prefix = familyCheckPrefix(options.family);
  const name = options.kind === 'staging-residue'
    ? `${prefix}:staging-residue`
    : options.kind === 'invalid-diagnosis-file'
    ? `${prefix}:diagnosis-file`
    : `${prefix}:generated-output`;
  return {
    name,
    ok: false,
    message: `${options.detail} ${REMEDIATE_GENERATE}`,
  };
}

function formatDiagnosisMessage(
  label: string,
  subject: string,
  familyLabel: string,
  diagnosis: ContributionDiagnosis,
): string {
  switch (diagnosis.state) {
    case 'unknown-zone':
      return `${label}: ${subject} targets "${diagnosis.zone}", which is not in the ${familyLabel} host descriptor. Fix the zone id or remove the contribution.`;
    case 'known-but-unmounted':
      return `${label}: ${subject} targets "${diagnosis.zone}", which is valid for the family but unmounted on this host (info only; not quarantined).`;
    case 'capacity-rejected':
      return `${label}: ${subject} in zone "${diagnosis.zone}" exceeded ${diagnosis.limit} (${diagnosis.capacity}); winners: [${
        diagnosis.winners.join(', ')
      }].`;
    case 'window-mismatch':
      return `${label}: ${subject} declared ${diagnosis.family}/v${diagnosis.declaredMajor}, outside host window [${
        diagnosis.hostMajors.join(', ')
      }] (quarantined, not silently dropped). ${REMEDIATE_UPDATE}`;
    case 'load-failure': {
      const mod = diagnosis.module ? ` [module ${diagnosis.module}]` : '';
      return `${label}: ${subject}${mod}: ${
        ensureSentence(diagnosis.message)
      } ${REMEDIATE_GENERATE}`;
    }
    case 'zone-contract-mismatch': {
      const served = diagnosis.servedVersions.map((version) => `v${version}`).join(', ');
      return `${label}: ${subject} targets "${diagnosis.zone}" (declared v${diagnosis.declaredVersion}; host serves [${served}]). ${REMEDIATE_UPDATE}`;
    }
    default: {
      const exhaustive: never = diagnosis;
      return `${label}: ${subject}: ${String(exhaustive)}`;
    }
  }
}

function ensureSentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function formatSubject(mountId: string, fullyQualifiedId?: string): string {
  return fullyQualifiedId ? `mountId "${mountId}" (${fullyQualifiedId})` : `mountId "${mountId}"`;
}

function looksLikeContainmentIssue(detail: string): boolean {
  return /\.\.|traversal|escapes|outside the installed package root|containment|symbolic link|must start with "\.\/"|must not be absolute/i
    .test(detail);
}
