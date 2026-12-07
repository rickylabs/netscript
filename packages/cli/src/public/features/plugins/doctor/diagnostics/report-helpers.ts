/**
 * Shared report construction and aggregation helpers for `plugin doctor` report families.
 *
 * @module
 */

import type {
  PluginDoctorCheck,
  PluginDoctorCheckStatus,
  PluginDoctorReport,
} from '../doctor-plugin-use-case.ts';

/** Build one `PluginDoctorCheck` record. */
export function check(
  id: string,
  title: string,
  status: PluginDoctorCheckStatus,
  message: string,
): PluginDoctorCheck {
  return { id, title, status, message };
}

/** Extract a human-readable string from an unknown thrown value. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Narrow optional doctor reports during final assembly. */
export function isPluginDoctorReport(
  value: PluginDoctorReport | undefined,
): value is PluginDoctorReport {
  return value !== undefined;
}

/** Compute worst-case aggregate status across one report's checks. */
export function aggregateStatus(checks: readonly PluginDoctorCheck[]): PluginDoctorCheckStatus {
  if (checks.some((item) => item.status === 'error')) return 'error';
  if (checks.some((item) => item.status === 'degraded')) return 'degraded';
  if (checks.some((item) => item.status === 'warning')) return 'warning';
  return 'healthy';
}

/** Normalize a scoped package or `plugin-*` name to its local plugin name. */
export function pluginLocalName(value: string): string {
  const segment = value.split('/').at(-1) ?? value;
  return segment.startsWith('plugin-') ? segment.slice('plugin-'.length) : segment;
}

/** Build a single-check workspace-scoped error report. */
export function workspaceErrorReport(
  id: string,
  title: string,
  error: unknown,
): PluginDoctorReport {
  return {
    pluginName: 'workspace',
    status: 'error',
    checks: [{
      id,
      title,
      status: 'error',
      message: errorMessage(error),
    }],
  };
}

/** Format `netscript.config.ts` load/validation failures into doctor reports. */
export function configErrorReports(error: unknown): readonly PluginDoctorReport[] {
  const issues = readValidationIssues(error);
  if (issues.length === 0) {
    return [workspaceErrorReport('config-load', 'Could not load netscript.config.ts.', error)];
  }
  return [{
    pluginName: 'workspace',
    status: 'error',
    checks: issues.map((issue, index) => ({
      id: `config:${index}:${issue.path}`,
      title: `Config field ${issue.path || '<root>'}`,
      status: 'error',
      message: `${issue.message} Fix netscript.config.ts and rerun: netscript plugin doctor`,
    })),
  }];
}

function readValidationIssues(
  error: unknown,
): readonly { readonly path: string; readonly message: string }[] {
  if (!error || typeof error !== 'object') return [];
  const rawIssues = Reflect.get(error, 'issues');
  if (!Array.isArray(rawIssues)) return [];
  return rawIssues.flatMap((issue) => {
    if (!issue || typeof issue !== 'object') return [];
    const path = Reflect.get(issue, 'path');
    const message = Reflect.get(issue, 'message');
    if (!Array.isArray(path) || typeof message !== 'string') return [];
    return [{ path: path.map(String).join('.'), message }];
  });
}
