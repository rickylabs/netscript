import { walk } from '@std/fs/walk';
import { deadline } from '@std/async/deadline';
import {
  createDashboardTelemetryApiReader,
  type DashboardTelemetryApiReader,
} from '../aspire-dashboard-api.ts';
import { appHostEvidence, resourceEvidence } from '../aspire-mcp/evidence.ts';
import { readAspireMcpEntryPoint } from '../aspire-mcp/entry-point.ts';
import { createStdioAspireMcpTransport } from '../aspire-mcp/stdio-transport.ts';
import { parseProcessEnvironment } from '../service-env/process-evidence.ts';

/** Fail without echoing credential material from any scanned surface. */
export function assertNoSecretBytes(label: string, text: string, secrets: readonly string[]): void {
  for (const [index, secret] of secrets.entries()) {
    if (secret.length < 8) throw new Error(`credential #${index} is too short to scan for`);
    if (text.includes(secret)) throw new Error(`${label} output contains credential #${index}`);
  }
}

/** Scan every resource's health evidence, including descriptions, exceptions and check data. */
export function assertHealthReportsHaveNoSecrets(
  topology: unknown,
  secrets: readonly string[],
): void {
  const visit = (value: unknown): void => {
    if (value === null || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (
        key === 'healthReports' || key === 'healthChecks' ||
        key === 'healthCheckDescriptions' || key === 'healthCheckDescription'
      ) {
        assertNoSecretBytes('aspire describe health evidence', JSON.stringify(child), secrets);
      } else if (typeof child === 'object') {
        visit(child);
      }
    }
  };
  visit(topology);
}

/** Scan all generated helper files without persisting their contents. */
export async function assertGeneratedHelpersHaveNoSecrets(
  projectRoot: string,
  secrets: readonly string[],
): Promise<void> {
  for await (const file of walk(`${projectRoot}/aspire/.helpers`, { includeDirs: false })) {
    assertNoSecretBytes('generated helper', await Deno.readTextFile(file.path), secrets);
  }
}

/** Scan the complete MCP exchange before redaction or persistence can hide a leak. */
export function assertMcpTranscriptHasNoSecrets(
  transcript: readonly unknown[],
  secrets: readonly string[],
): void {
  assertNoSecretBytes('MCP list_resources', JSON.stringify(transcript), secrets);
}

/** Scan the live list_resources exchange in memory and close only the transport we started. */
export async function assertMcpResourcesHaveNoSecrets(
  projectRoot: string,
  appHost: string,
  secrets: readonly string[],
  target: string = 'postgres',
): Promise<void> {
  const transport = createStdioAspireMcpTransport(await readAspireMcpEntryPoint(projectRoot));
  try {
    await deadline(transport.initialize(), 30_000);
    const hosts = appHostEvidence(await deadline(transport.callTool('list_apphosts'), 30_000));
    const expected = await Deno.realPath(appHost);
    const paths = await Promise.all(hosts.inScope.map((path) => Deno.realPath(path)));
    if (!paths.includes(expected)) throw new Error('suite AppHost is missing from MCP scope');
    if (hosts.inScope.length > 1) {
      await deadline(transport.callTool('select_apphost', { appHostPath: expected }), 30_000);
    }
    const resources = await deadline(transport.callTool('list_resources'), 30_000);
    assertMcpTranscriptHasNoSecrets(transport.transcript(), secrets);
    if (!resourceEvidence(resources).names.includes(target)) {
      throw new Error(`MCP list_resources omitted ${target}`);
    }
  } catch {
    assertMcpTranscriptHasNoSecrets(transport.transcript(), secrets);
    throw new Error('MCP credential scan failed; raw diagnostics withheld');
  } finally {
    await transport.close();
  }
}

/** Scan live Aspire Dashboard API resources and logs payloads and require authentic target structure. */
export async function assertDashboardApiHasNoSecrets(
  dashboardUrl: string,
  secrets: readonly string[],
  createReader: (dashboardUrl: string) => DashboardTelemetryApiReader =
    createDashboardTelemetryApiReader,
): Promise<readonly string[]> {
  const reader = createReader(dashboardUrl);
  const endpoints = ['resources', 'logs'] as const;
  for (const path of endpoints) {
    const search = path === 'logs' ? new URLSearchParams({ limit: '200' }) : new URLSearchParams();
    const response = await reader(path, search);
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`aspire dashboard api ${path} returned ${response.status}`);
    }
    assertNoSecretBytes(`aspire dashboard api (${path})`, text, secrets);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`aspire dashboard api (${path}) returned invalid JSON`);
    }
    if (path === 'resources') {
      const entries = Array.isArray(parsed)
        ? parsed
        : (isRecord(parsed) && Array.isArray(parsed.data) ? parsed.data : undefined);
      if (!entries || !entries.some((entry) => isRecord(entry) && entry.name === 'users')) {
        throw new Error('aspire dashboard api (resources) omitted target resource users');
      }
    } else {
      const resourceLogs = isRecord(parsed) && Array.isArray(parsed.resourceLogs)
        ? parsed.resourceLogs
        : (isRecord(parsed) && isRecord(parsed.data) && Array.isArray(parsed.data.resourceLogs)
          ? parsed.data.resourceLogs
          : undefined);
      if (!resourceLogs) {
        throw new Error('aspire dashboard api (logs) omitted resourceLogs payload');
      }
    }
  }
  return endpoints;
}

/** Options parameterizing consumer connection-string redaction checks by database target. */
export interface ConsumerRedactionOptions {
  /** Database config key / Aspire resource name (defaults to `'postgres'`). */
  readonly target?: string;
  /** Whether legacy `prisma-studio` must be verified alongside `users` (defaults to `true`). */
  readonly hasPrismaStudio?: boolean;
}

function targetUriEnvKey(target: string): string {
  return `${target.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '').toUpperCase()}_URI`;
}

/** Verify consumers are Running with redacted DB connection env vars in describe. */
export function assertConsumerConnectionStringsRedacted(
  topology: unknown,
  options: ConsumerRedactionOptions = {},
): {
  readonly postgresPort: number;
  readonly usersPid?: number;
  readonly prismaStudioPid: number | undefined;
  readonly usersResourceName: string;
  readonly prismaStudioResourceName: string;
  readonly prismaStudioUrl: string | undefined;
} {
  const dbTarget = options.target ?? 'postgres';
  const hasPrismaStudio = options.hasPrismaStudio ?? true;
  const uriEnvKey = targetUriEnvKey(dbTarget);
  const resources = isRecord(topology) && Array.isArray(topology.resources)
    ? topology.resources.filter(isRecord)
    : undefined;
  if (!resources) throw new Error('aspire describe omitted resources[]');

  const postgres = findExactResource(resources, dbTarget);
  if (!postgres) throw new Error(`aspire describe omitted ${dbTarget} resource`);
  const postgresPort = extractTcpPort(postgres);

  const consumers = hasPrismaStudio ? ['users', 'prisma-studio'] as const : ['users'] as const;
  for (const target of consumers) {
    const resource = findExactResource(resources, target);
    if (!resource) throw new Error(`aspire describe omitted ${target} resource`);
    if (resource.state !== 'Running') {
      throw new Error(`${target} state is ${JSON.stringify(resource.state)}, expected "Running"`);
    }
    const env = isRecord(resource.environment) ? resource.environment : undefined;
    if (!env) throw new Error(`${target} omitted environment object`);
    if (!('DATABASE_URL' in env) || env.DATABASE_URL !== null) {
      throw new Error(`${target} DATABASE_URL is not redacted to null in aspire describe`);
    }
    if (!(uriEnvKey in env) || env[uriEnvKey] !== null) {
      throw new Error(`${target} ${uriEnvKey} is not redacted to null in aspire describe`);
    }
    const connKeys = Object.keys(env).filter((key) => key.startsWith('ConnectionStrings__'));
    if (connKeys.length === 0 || connKeys.some((key) => env[key] !== null)) {
      throw new Error(`${target} ConnectionStrings__* is not redacted to null in aspire describe`);
    }
  }

  const users = findExactResource(resources, 'users')!;
  const prismaStudio = hasPrismaStudio ? findExactResource(resources, 'prisma-studio')! : undefined;
  const usersResourceName = typeof users.name === 'string' ? users.name : 'users';
  const prismaStudioResourceName = prismaStudio && typeof prismaStudio.name === 'string'
    ? prismaStudio.name
    : 'prisma-studio';
  const readPid = (resource: Record<string, unknown> | undefined): number | undefined => {
    const raw = resource && isRecord(resource.properties)
      ? resource.properties['executable.pid']
      : undefined;
    return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw : undefined;
  };
  const usersPid = readPid(users);
  return {
    postgresPort,
    ...(usersPid !== undefined ? { usersPid } : {}),
    prismaStudioPid: readPid(prismaStudio),
    usersResourceName,
    prismaStudioResourceName,
    prismaStudioUrl: prismaStudio ? extractOptionalHttpUrl(prismaStudio) : undefined,
  };
}

/** Verified Postgres database identity parsed from a consumer process connection string. */
export interface VerifiedProcessDatabaseConnection {
  /** Target database name carried by the consumer process connection strings. */
  readonly databaseName: string;
  /** Authenticated PostgreSQL username parsed from the consumer connection string, when URI-shaped. */
  readonly username?: string;
}

/** Options parameterizing live process connection-string verification. */
export interface ProcessDatabaseConnectionOptions {
  /** Database config key (defaults to `'postgres'`, resolving `POSTGRES_URI` / `MAIN_URI`). */
  readonly target?: string;
  /** Expected scoped PostgreSQL role (e.g. `'netscript_tenant_runtime'`). */
  readonly expectedRole?: string;
  /** Forbidden superuser role (e.g. `'postgres'`) that must never appear in consumer env. */
  readonly forbiddenRole?: string;
}

/** Verify live consumer process env carries working Postgres port, database, role, and password without leaking it. */
export function assertProcessDatabaseConnection(
  env: ReadonlyMap<string, string>,
  expectedPort: number,
  expectedPassword: string,
  label: string,
  options: ProcessDatabaseConnectionOptions = {},
): VerifiedProcessDatabaseConnection {
  const dbTarget = options.target ?? 'postgres';
  const uriKey = targetUriEnvKey(dbTarget);
  const databaseUrl = env.get('DATABASE_URL');
  if (!databaseUrl) throw new Error(`${label} process omitted DATABASE_URL`);
  const targetUri = env.get(uriKey);
  if (!targetUri) throw new Error(`${label} process omitted ${uriKey}`);

  const databasePort = parseConnectionPort(databaseUrl);
  if (databasePort !== expectedPort) {
    throw new Error(
      `${label} process DATABASE_URL port ${
        databasePort ?? 'unknown'
      } did not match expected Postgres port ${expectedPort}`,
    );
  }
  const uriPort = parseConnectionPort(targetUri);
  if (uriPort !== expectedPort) {
    throw new Error(
      `${label} process ${uriKey} port ${
        uriPort ?? 'unknown'
      } did not match expected Postgres port ${expectedPort}`,
    );
  }
  const urlDbName = parseConnectionDatabaseName(databaseUrl);
  if (!urlDbName) {
    throw new Error(`${label} process DATABASE_URL omitted a target database name`);
  }
  const uriDbName = parseConnectionDatabaseName(targetUri);
  if (!uriDbName) {
    throw new Error(`${label} process ${uriKey} omitted a target database name`);
  }
  if (urlDbName !== uriDbName) {
    throw new Error(
      `${label} process DATABASE_URL (${JSON.stringify(urlDbName)}) and ${uriKey} (${
        JSON.stringify(uriDbName)
      }) targeted different databases`,
    );
  }
  if (
    !databaseUrl.includes(expectedPassword) ||
    (targetUri !== databaseUrl && !targetUri.includes(expectedPassword))
  ) {
    throw new Error(`${label} process connection string did not match expected credential`);
  }
  const username = parseConnectionUsername(databaseUrl);
  if (options.expectedRole !== undefined && username !== options.expectedRole) {
    throw new Error(
      `${label} process DATABASE_URL username ${
        JSON.stringify(username)
      } did not match expected role ${JSON.stringify(options.expectedRole)}`,
    );
  }
  if (options.forbiddenRole !== undefined && username === options.forbiddenRole) {
    throw new Error(
      `${label} process DATABASE_URL must not use privileged role ${
        JSON.stringify(options.forbiddenRole)
      }`,
    );
  }
  return {
    databaseName: urlDbName,
    ...(username && (options.expectedRole !== undefined || options.forbiddenRole !== undefined)
      ? { username }
      : {}),
  };
}

/** Read and parse a running Linux process's /proc/<pid>/environ without exposing secret bytes. */
export async function readProcessEnvironmentByPid(pid: number): Promise<Map<string, string>> {
  return parseProcessEnvironment(await Deno.readFile(`/proc/${pid}/environ`));
}

function findExactResource(
  resources: readonly Record<string, unknown>[],
  target: string,
): Record<string, unknown> | undefined {
  return resources.find((entry) => entry.displayName === target || entry.name === target);
}

function extractOptionalHttpUrl(resource: Record<string, unknown>): string | undefined {
  const urls = Array.isArray(resource.urls) ? resource.urls : [];
  for (const item of urls) {
    const raw = isRecord(item) ? item.url : item;
    if (typeof raw === 'string' && /^https?:\/\//.test(raw)) return raw;
  }
  return undefined;
}

function extractTcpPort(resource: Record<string, unknown>): number {
  const urls = Array.isArray(resource.urls) ? resource.urls : [];
  for (const item of urls) {
    const raw = isRecord(item) ? item.url : item;
    if (typeof raw !== 'string' || !/^(?:tcp|postgres(?:ql)?):\/\//.test(raw)) continue;
    const port = parseConnectionPort(raw);
    if (port !== undefined) return port;
  }
  throw new Error('postgres resource exposed no TCP port');
}

function parseConnectionUsername(connection: string): string | undefined {
  try {
    const url = new URL(connection.trim());
    if (url.username) return decodeURIComponent(url.username);
  } catch {
    // Check Npgsql keyword/value dialect below.
  }
  for (const segment of connection.split(';')) {
    const match = /^\s*(?:username|user id|user name|userid|uid)\s*=\s*(.+?)\s*$/i.exec(segment);
    if (match && match[1]) return match[1].trim();
  }
  return undefined;
}

function parseConnectionPort(connection: string): number | undefined {
  try {
    const url = new URL(connection.trim());
    if (url.port) {
      const port = Number(url.port);
      if (Number.isInteger(port) && port >= 1 && port <= 65_535) return port;
    }
  } catch {
    // Check Npgsql keyword/value dialect below.
  }
  for (const segment of connection.split(';')) {
    const match = /^\s*port\s*=\s*(\d+)\s*$/i.exec(segment);
    if (match) {
      const port = Number(match[1]);
      if (Number.isInteger(port) && port >= 1 && port <= 65_535) return port;
    }
  }
  return undefined;
}

function parseConnectionDatabaseName(connection: string): string | undefined {
  try {
    const url = new URL(connection.trim());
    const rawSegment = url.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
    const decoded = rawSegment ? decodeURIComponent(rawSegment).trim() : '';
    if (decoded) return decoded;
  } catch {
    // Check Npgsql keyword/value dialect below.
  }
  for (const segment of connection.split(';')) {
    const match = /^\s*(?:database|initial\s+catalog)\s*=\s*(.+?)\s*$/i.exec(segment);
    if (match) {
      const value = match[1].replace(/^['"]|['"]$/g, '').trim();
      if (value) return value;
    }
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
