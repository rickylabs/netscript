/**
 * Internal database connectivity diagnostics for service startup.
 *
 * @module
 */

import { createServiceLogger } from '@netscript/logger';
import type { ServiceHealthDatabase } from '../types.ts';

const DEFAULT_CHECK_TIMEOUT_MS = 3_000;
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_RETRY_DELAY_MS = 2_000;

/** Options for {@linkcode createDatabaseConnectivityStartupHook}. */
export interface DatabaseConnectivityStartupOptions {
  readonly serviceName: string;
  readonly database: ServiceHealthDatabase;
  /** Per-probe timeout passed to `DbHealthPort.checkHealth()`. Defaults to 3,000 ms. */
  readonly timeoutMs?: number;
  /** Maximum attempts before failing startup. Defaults to 3. */
  readonly maxRetries?: number;
  /** Delay between retry attempts in milliseconds. Defaults to 2,000 ms. */
  readonly retryDelayMs?: number;
}

/** Create a startup hook that verifies database connectivity via `DbHealthPort.checkHealth()`. */
export function createDatabaseConnectivityStartupHook(
  options: DatabaseConnectivityStartupOptions,
): () => Promise<void> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS;
  const maxRetries = Math.max(1, options.maxRetries ?? DEFAULT_MAX_RETRIES);
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS);
  return async () => {
    const logger = createServiceLogger(options.serviceName);
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const report = await options.database.checkHealth({ timeoutMs });
      if (report.healthy) {
        logger.info('Database connectivity verified', {
          service: options.serviceName,
          target: report.target,
          durationMs: report.durationMs,
        });
        return;
      }
      if (attempt < maxRetries) {
        logger.warn('Database health check failed; retrying', {
          service: options.serviceName,
          target: report.target,
          code: report.code,
          attempt,
          maxRetries,
          retryDelayMs,
        });
        await delay(retryDelayMs);
        continue;
      }
      throw new Error(`Database connectivity check failed (${report.code})`);
    }
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
