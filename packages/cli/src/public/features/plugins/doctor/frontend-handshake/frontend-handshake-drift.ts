import type { FrontendHandshakeFinding } from '../../../../../kernel/application/plugin/frontend-handshake-sync.ts';
import { formatFrontendHandshakes } from '../../../../../kernel/application/plugin/frontend-handshake.ts';
import type { PluginDoctorCheck, PluginDoctorCheckStatus } from '../doctor-plugin-use-case.ts';

const FRONTEND_HANDSHAKE_TITLE = 'Frontend handshake matches generated cache';
const FRONTEND_HANDSHAKE_REMEDIATION = 'Run: netscript generate plugins';

/**
 * Map one frontend handshake finding to a doctor check keyed by installation id. Messages name the
 * installation and its package, and drift messages name both values.
 */
export function frontendHandshakeCheck(finding: FrontendHandshakeFinding): PluginDoctorCheck {
  if (finding.kind === 'invalid-cache') {
    return check(
      'frontend-handshake:cache',
      'error',
      `${finding.path} is not a valid frontend handshake cache. ${FRONTEND_HANDSHAKE_REMEDIATION}`,
    );
  }
  if (finding.kind === 'unsafe-cache') {
    return check(
      'frontend-handshake:cache',
      'error',
      `${finding.path} cannot be read safely: ${finding.reason}. Replace it with a regular file ` +
        `inside the project, then run: netscript generate plugins`,
    );
  }
  const id = `frontend-handshake:${finding.installationId}`;
  const subject = finding.packageName === undefined
    ? finding.installationId
    : `${finding.installationId} (${finding.packageName})`;
  switch (finding.kind) {
    case 'current':
      return check(
        id,
        'healthy',
        `${subject}: module and generated cache agree on ${
          formatFrontendHandshakes(finding.handshakes)
        }.`,
      );
    case 'drift':
      return check(
        id,
        'error',
        `${subject}: handshake drift: module declares ${
          formatFrontendHandshakes(finding.module)
        } (export ${finding.moduleExport}); generated cache records ${
          formatFrontendHandshakes(finding.cached)
        } (export ${finding.cachedExport}). ${FRONTEND_HANDSHAKE_REMEDIATION}`,
      );
    case 'not-generated':
      return check(
        id,
        'warning',
        `${subject}: module declares ${
          formatFrontendHandshakes(finding.module)
        }; the generated cache has no entry. ${FRONTEND_HANDSHAKE_REMEDIATION}`,
      );
    case 'orphaned':
      return check(
        id,
        'warning',
        `${subject}: generated cache records ${
          formatFrontendHandshakes(finding.cached)
        } but no installed manifest declares a frontend pointer. ${FRONTEND_HANDSHAKE_REMEDIATION}`,
      );
    case 'invalid-manifest':
    case 'invalid-pointer':
    case 'invalid-installation':
      return check(id, 'error', [finding.message, ...finding.issues].join(' '));
    case 'probe-failed':
      return check(
        id,
        'error',
        `${subject}: could not read the frontend module handshake: ${finding.message}`,
      );
    case 'invalid-envelope':
      return check(
        id,
        'error',
        `${subject}: the frontend module exports an invalid envelope: ${finding.message}`,
      );
    case 'excluded':
      return check(
        `${id}:excluded`,
        'warning',
        `${subject}: an advisory envelope is excluded from the cache: ${finding.message}`,
      );
  }
}

function check(
  id: string,
  status: PluginDoctorCheckStatus,
  message: string,
): PluginDoctorCheck {
  return { id, title: FRONTEND_HANDSHAKE_TITLE, status, message };
}
