/**
 * AppHost and Docker daemon topology report families for `plugin doctor`.
 *
 * @module
 */

import type { NetScriptConfig } from '@netscript/config';
import {
  assessDockerTopology,
  type DockerEndpoint,
  type DockerTopologyFinding,
  type DockerTopologyInspector,
  type DockerTopologyVerdict,
  type PublishedBindingsObservation,
} from '../../../../../kernel/domain/docker-topology.ts';
import type {
  AppHostInspection,
  AppHostInspector,
  PluginDoctorCheck,
  PluginDoctorCheckStatus,
  PluginDoctorReport,
} from '../doctor-plugin-use-case.ts';
import { aggregateStatus, check, workspaceErrorReport } from './report-helpers.ts';

/** AppHost snapshot, or the error that prevented one. */
export type AppHostObservation = AppHostInspection | {
  readonly status: 'failed';
  readonly error: unknown;
};

const TOPOLOGY_STATUS: Readonly<Record<DockerTopologyVerdict, PluginDoctorCheckStatus>> = {
  local: 'healthy',
  mismatch: 'error',
  inconclusive: 'warning',
};

/** Inspect the running AppHost, capturing unexpected failures as an explicit observation. */
export async function inspectAppHost(
  projectRoot: string,
  inspector: AppHostInspector,
  childResources: readonly string[],
): Promise<AppHostObservation> {
  try {
    return await inspector.inspect(projectRoot, childResources);
  } catch (error) {
    return { status: 'failed', error };
  }
}

/** Build the `apphost` report family from a captured AppHost observation. */
export function diagnoseAppHost(
  config: NetScriptConfig,
  snapshot: AppHostObservation,
): PluginDoctorReport {
  if (snapshot.status === 'failed') {
    return workspaceErrorReport(
      'apphost:inspection',
      'Could not inspect Aspire AppHost.',
      snapshot.error,
    );
  }
  if (snapshot.status === 'unavailable') {
    return {
      pluginName: 'apphost',
      status: 'warning',
      checks: [{
        id: 'apphost:inspection-unavailable',
        title: 'Aspire AppHost inspection available',
        status: 'warning',
        message: snapshot.reason,
      }],
    };
  }
  if (snapshot.status === 'not-running') {
    return {
      pluginName: 'apphost',
      status: 'warning',
      checks: [{
        id: 'apphost:not-running',
        title: 'Aspire AppHost running',
        status: 'warning',
        message: 'No AppHost is running for this project. Start it and rerun plugin doctor.',
      }],
    };
  }
  const observed = new Map(snapshot.resources.map((resource) => [resource.name, resource]));
  const checks = configuredResourceNames(config).map((name): PluginDoctorCheck => {
    const resource = observed.get(name);
    if (!resource) {
      return {
        id: `apphost:missing:${name}`,
        title: `AppHost resource ${name}`,
        status: 'error',
        message: `Configured resource "${name}" is missing from the running AppHost.`,
      };
    }
    const reportsReady = resource.healthReports !== undefined &&
      (Array.isArray(resource.healthReports)
        ? resource.healthReports.length > 0
        : Object.keys(resource.healthReports).length > 0);
    const aspireHealthy = resource.state?.toLowerCase() === 'running' &&
      resource.healthStatus?.toLowerCase() === 'healthy';
    const status = !aspireHealthy ? 'error' : reportsReady ? 'healthy' : 'warning';
    return {
      id: `apphost:resource:${name}`,
      title: `AppHost resource ${name}`,
      status,
      message: status === 'healthy'
        ? 'Running and healthy'
        : status === 'warning'
        ? `Resource "${name}" reports Healthy but has no readiness evidence.`
        : `Resource "${name}" is ${resource.state ?? 'unknown'} / ${
          resource.healthStatus ?? 'unknown'
        }.`,
    };
  });
  return { pluginName: 'apphost', status: aggregateStatus(checks), checks };
}

/** Build the `docker` daemon locality and published-bindings report family. */
export async function diagnoseDockerTopology(
  appHost: AppHostObservation | undefined,
  inspector: DockerTopologyInspector,
): Promise<PluginDoctorReport> {
  try {
    const endpoint = await inspector.inspectEndpoint();
    const bindings = await observeAppHostBindings(appHost, endpoint, inspector);
    const assessment = assessDockerTopology(endpoint, bindings);
    const checks = [
      topologyCheck('docker:endpoint', 'Docker daemon endpoint', assessment.endpoint),
      topologyCheck(
        'docker:published-bindings',
        'Published container bindings',
        assessment.bindings,
      ),
    ];
    return { pluginName: 'docker', status: aggregateStatus(checks), checks };
  } catch (error) {
    return workspaceErrorReport('docker:inspection', 'Could not inspect Docker topology.', error);
  }
}

async function observeAppHostBindings(
  appHost: AppHostObservation | undefined,
  endpoint: DockerEndpoint,
  inspector: DockerTopologyInspector,
): Promise<PublishedBindingsObservation | undefined> {
  if (appHost?.status === 'not-running') return undefined;
  if (appHost?.status !== 'running') {
    return unavailableBindings('the AppHost could not be inspected');
  }
  if (endpoint.locality === 'unknown') {
    return unavailableBindings('the Docker endpoint is unknown');
  }
  const containers = appHost.resources.filter((resource) =>
    resource.resourceType?.toLowerCase() === 'container'
  );
  const unnamed = containers.filter((resource) => !resource.instanceName);
  if (unnamed.length > 0) {
    return {
      status: 'unavailable',
      reason: `the AppHost reported no instance name for container resource(s) ${
        unnamed.map((resource) => resource.name).join(', ')
      }, so their containers cannot be attributed.`,
    };
  }
  return await inspector.inspectPublishedBindings(
    endpoint,
    containers.flatMap((resource) => resource.instanceName ? [resource.instanceName] : []),
  );
}

function unavailableBindings(cause: string): PublishedBindingsObservation {
  return {
    status: 'unavailable',
    reason: `${cause}, so published container bindings were not compared.`,
  };
}

function topologyCheck(
  id: string,
  title: string,
  finding: DockerTopologyFinding,
): PluginDoctorCheck {
  return check(id, title, TOPOLOGY_STATUS[finding.verdict], finding.message);
}

function configuredResourceNames(config: NetScriptConfig): readonly string[] {
  const databaseNames = config.databases.config.flatMap((database) =>
    database.name ? [database.name] : []
  );
  return [
    ...new Set([
      ...Object.keys(config.services ?? {}),
      ...Object.keys(config.apps ?? {}),
      ...databaseNames,
    ]),
  ].sort();
}
