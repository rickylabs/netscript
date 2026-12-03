/**
 * Process file-descriptor limit raising and EMFILE load-shedding helpers.
 *
 * Standalone binaries produced by `deno compile` inherit Docker's default soft
 * `RLIMIT_NOFILE` limit (`1024` on stock Linux containers), whereas `deno run`
 * raises soft `nofile` toward `ulimit -Hn`. This module raises soft `nofile`
 * at listener startup when POSIX FFI access is permitted, reports current FD
 * limits cleanly without triggering permission prompts, and provides an explicit
 * concurrency-admission / `EMFILE` load-shedding guard returning HTTP `503`.
 *
 * @module
 */

const LINUX_RLIMIT_NOFILE = 7;
const LINUX_STRUCT_RLIMIT_BYTES = 16;

/** Resolved process open-file descriptor limits and startup raise status. */
export interface NofileLimitStatus {
  /** Host OS reported by `Deno.build.os`. */
  readonly platform: string;
  /** Active soft file-descriptor limit (`Infinity` when unlimited or unknown). */
  readonly softLimit: number;
  /** Maximum hard file-descriptor limit (`Infinity` when unlimited or unknown). */
  readonly hardLimit: number;
  /** Whether this call raised the active soft limit toward the hard limit. */
  readonly raised: boolean;
  /** Prior soft limit observed before raising, when `raised === true`. */
  readonly previousSoftLimit?: number;
  /** Diagnostic explanation when soft limits remain low and could not be raised. */
  readonly reason?: string;
}

function hasGrantedPermission(desc: Deno.PermissionDescriptor): boolean {
  try {
    return Deno.permissions.querySync(desc).state === 'granted';
  } catch {
    return false;
  }
}

function parseLimitToken(raw: string): number {
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'unlimited') return Infinity;
  const parsed = Number.parseInt(normalized, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : Infinity;
}

/**
 * Parses `Max open files` soft and hard limits from Linux `/proc/self/limits` content.
 */
export function parseProcSelfLimitsNofile(
  limitsText: string,
): { readonly softLimit: number; readonly hardLimit: number } {
  for (const line of limitsText.split('\n')) {
    if (!line.startsWith('Max open files')) continue;
    const match = line.match(/^Max open files\s+(\S+)\s+(\S+)/);
    if (!match) break;
    return {
      softLimit: parseLimitToken(match[1]),
      hardLimit: parseLimitToken(match[2]),
    };
  }
  return { softLimit: Infinity, hardLimit: Infinity };
}

/**
 * Reads current process soft and hard `RLIMIT_NOFILE` values without throwing.
 */
export function readNofileLimits(): { readonly softLimit: number; readonly hardLimit: number } {
  if (Deno.build.os !== 'linux') {
    return { softLimit: Infinity, hardLimit: Infinity };
  }
  if (!hasGrantedPermission({ name: 'read', path: '/proc/self/limits' })) {
    return { softLimit: Infinity, hardLimit: Infinity };
  }
  try {
    return parseProcSelfLimitsNofile(Deno.readTextFileSync('/proc/self/limits'));
  } catch {
    return { softLimit: Infinity, hardLimit: Infinity };
  }
}

function isHostLittleEndian(): boolean {
  const bytes = new Uint8Array(new Uint16Array([0x0102]).buffer);
  return bytes[0] === 0x02;
}

/**
 * Attempts to raise Linux soft `RLIMIT_NOFILE` up to the current hard limit.
 *
 * Never throws: if the host is non-Linux, lacks FFI permission, or denies the
 * syscall, it returns the current known limits and diagnostic reason so the
 * listener can configure defensive `503` load-shedding accordingly.
 */
export function raiseNofileLimit(): NofileLimitStatus {
  const platform = Deno.build.os;
  const initial = readNofileLimits();

  if (platform !== 'linux') {
    return {
      platform,
      softLimit: initial.softLimit,
      hardLimit: initial.hardLimit,
      raised: false,
    };
  }

  if (
    Number.isFinite(initial.softLimit) &&
    Number.isFinite(initial.hardLimit) &&
    initial.softLimit >= initial.hardLimit
  ) {
    return {
      platform,
      softLimit: initial.softLimit,
      hardLimit: initial.hardLimit,
      raised: false,
      reason: initial.softLimit < 4096 ? 'hard_limit_below_4096' : undefined,
    };
  }

  if (!hasGrantedPermission({ name: 'ffi' })) {
    return {
      platform,
      softLimit: initial.softLimit,
      hardLimit: initial.hardLimit,
      raised: false,
      reason: 'ffi_permission_not_granted',
    };
  }

  let libc:
    | Deno.DynamicLibrary<{
      readonly getrlimit: { readonly parameters: ['i32', 'buffer']; readonly result: 'i32' };
      readonly setrlimit: { readonly parameters: ['i32', 'buffer']; readonly result: 'i32' };
    }>
    | undefined;

  try {
    libc = Deno.dlopen('libc.so.6', {
      getrlimit: { parameters: ['i32', 'buffer'], result: 'i32' },
      setrlimit: { parameters: ['i32', 'buffer'], result: 'i32' },
    });

    const buf = new Uint8Array(LINUX_STRUCT_RLIMIT_BYTES);
    const view = new DataView(buf.buffer);
    const le = isHostLittleEndian();

    if (libc.symbols.getrlimit(LINUX_RLIMIT_NOFILE, buf) !== 0) {
      return {
        platform,
        softLimit: initial.softLimit,
        hardLimit: initial.hardLimit,
        raised: false,
        reason: 'getrlimit_failed',
      };
    }

    const rlimCur = view.getBigUint64(0, le);
    const rlimMax = view.getBigUint64(8, le);
    const softBefore = rlimCur === 0xffffffffffffffffn ? Infinity : Number(rlimCur);
    const hardBefore = rlimMax === 0xffffffffffffffffn ? Infinity : Number(rlimMax);

    if (rlimCur >= rlimMax) {
      return {
        platform,
        softLimit: softBefore,
        hardLimit: hardBefore,
        raised: false,
        reason: softBefore < 4096 ? 'hard_limit_below_4096' : undefined,
      };
    }

    view.setBigUint64(0, rlimMax, le);
    if (libc.symbols.setrlimit(LINUX_RLIMIT_NOFILE, buf) !== 0) {
      return {
        platform,
        softLimit: softBefore,
        hardLimit: hardBefore,
        raised: false,
        reason: 'setrlimit_failed',
      };
    }

    return {
      platform,
      softLimit: hardBefore,
      hardLimit: hardBefore,
      raised: true,
      previousSoftLimit: softBefore,
    };
  } catch {
    return {
      platform,
      softLimit: initial.softLimit,
      hardLimit: initial.hardLimit,
      raised: false,
      reason: 'libc_setrlimit_unavailable',
    };
  } finally {
    libc?.close();
  }
}

/**
 * Computes a safe concurrent-request ceiling from the active `RLIMIT_NOFILE`
 * limit (or returns an explicit caller override).
 *
 * When `softLimit < 4096` (e.g. a constrained container or unraised binary),
 * returning HTTP `503` load-shedding once active requests exceed half the FD
 * budget keeps spare descriptors available for socket `accept()`, database pools,
 * and health checks, preventing unhandled `os error 24` process crashes.
 */
export function computeSafeConcurrencyLimit(
  status: NofileLimitStatus,
  override?: number,
): number {
  if (override !== undefined) {
    if (!Number.isFinite(override) || !Number.isInteger(override) || override < 1) {
      throw new RangeError(
        `Invalid maxConcurrentRequests override: expected a positive finite integer, received ${override}.`,
      );
    }
    return override;
  }
  if (!Number.isFinite(status.softLimit) || status.softLimit <= 0) {
    return Infinity;
  }
  if (status.softLimit < 4096) {
    return Math.max(8, Math.floor(status.softLimit * 0.5));
  }
  return Math.max(1024, Math.floor(status.softLimit * 0.75));
}

/**
 * Detects POSIX `EMFILE` / `os error 24` ("Too many open files") across nested error causes.
 */
export function isEmfileError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current !== null && current !== undefined; depth++) {
    if (typeof current === 'object') {
      const record = current as {
        readonly code?: unknown;
        readonly errno?: unknown;
        readonly message?: unknown;
        readonly cause?: unknown;
      };
      if (record.code === 'EMFILE' || record.errno === 24 || record.errno === -24) {
        return true;
      }
      if (
        typeof record.message === 'string' &&
        /too many open files|os error 24|\bEMFILE\b/i.test(record.message)
      ) {
        return true;
      }
      current = record.cause;
      continue;
    }
    if (typeof current === 'string') {
      return /too many open files|os error 24|\bEMFILE\b/i.test(current);
    }
    break;
  }
  return false;
}

/**
 * Builds a `503 Service Unavailable` response with `Connection: close` and `Retry-After`
 * to shed load gracefully under file-descriptor pressure without leaking sockets.
 */
export function createOverloadResponse(
  code: 'OVERLOAD_SHEDDING' | 'FD_EXHAUSTION',
  message: string,
): Response {
  return new Response(
    JSON.stringify({
      error: 'SERVICE_UNAVAILABLE',
      code,
      message,
    }),
    {
      status: 503,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'retry-after': '1',
        connection: 'close',
      },
    },
  );
}
