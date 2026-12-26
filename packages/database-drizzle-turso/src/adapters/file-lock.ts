const inProcessQueues = new Map<string, Promise<void>>();

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Migration cancelled.', 'AbortError');
  }
}

function parentDirOf(filePath: string): string | undefined {
  const slash = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  if (slash <= 0) return undefined;
  const dir = filePath.slice(0, slash);
  if (!dir || dir === '.' || /^[a-zA-Z]:$/.test(dir)) return undefined;
  return dir;
}

function normalizeSegments(rawPath: string): string {
  const isAbs = rawPath.startsWith('/');
  const driveMatch = rawPath.match(/^[a-zA-Z]:\//);
  const prefix = driveMatch ? driveMatch[0] : isAbs ? '/' : '';
  const parts = rawPath.slice(prefix.length).split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') stack.pop();
      else if (!prefix) stack.push('..');
    } else {
      stack.push(part);
    }
  }
  return prefix + stack.join('/');
}

function resolveLockKey(lockPath: string): string {
  const normalized = lockPath.replaceAll('\\', '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:\//.test(normalized)) {
    return normalizeSegments(normalized);
  }
  try {
    return normalizeSegments(`${Deno.cwd().replaceAll('\\', '/')}/${normalized}`);
  } catch {
    return normalizeSegments(normalized);
  }
}

/**
 * Serialize file-backed Turso (`Local`/`Sync`) migration critical sections both in-process
 * (FIFO queue) and across OS processes via an advisory exclusive file lock (`flock` / `LockFileEx`).
 *
 * The sidecar `<db>.ns.lock` file is intentionally not unlinked on unlock so concurrent
 * cross-process waiters never contend on distinct inodes.
 */
export async function withCrossProcessFileLock<T>(
  location: string,
  work: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  checkAborted(signal);
  if (location === ':memory:' || location.startsWith('file::memory:')) {
    return await work();
  }

  const lockPath = `${location}.ns.lock`;
  const queueKey = resolveLockKey(lockPath);
  const previous = inProcessQueues.get(queueKey) ?? Promise.resolve();
  let releaseQueue!: () => void;
  const current = new Promise<void>((resolve) => {
    releaseQueue = resolve;
  });
  const tail = previous.then(() => current);
  inProcessQueues.set(queueKey, tail);

  try {
    if (signal) {
      await new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
          reject(new DOMException('Migration cancelled.', 'AbortError'));
          return;
        }
        const onAbort = () => reject(new DOMException('Migration cancelled.', 'AbortError'));
        signal.addEventListener('abort', onAbort, { once: true });
        previous.then(() => {
          signal.removeEventListener('abort', onAbort);
          resolve();
        });
      });
    } else {
      await previous;
    }
  } catch (error) {
    previous.then(() => {
      releaseQueue();
      if (inProcessQueues.get(queueKey) === tail) inProcessQueues.delete(queueKey);
    });
    throw error;
  }

  try {
    checkAborted(signal);
    const parent = parentDirOf(lockPath);
    if (parent) {
      await Deno.mkdir(parent, { recursive: true }).catch(() => {});
    }
    const lockFile = await Deno.open(lockPath, { create: true, write: true });
    let locked = false;
    let deferredCleanup = false;
    try {
      if (signal) {
        let aborted = false;
        const lockPromise = lockFile.lock(true);
        await new Promise<void>((resolve, reject) => {
          if (signal.aborted) {
            aborted = true;
            deferredCleanup = true;
            reject(new DOMException('Migration cancelled.', 'AbortError'));
            return;
          }
          const onAbort = () => {
            aborted = true;
            deferredCleanup = true;
            reject(new DOMException('Migration cancelled.', 'AbortError'));
          };
          signal.addEventListener('abort', onAbort, { once: true });
          lockPromise.then(
            () => {
              signal.removeEventListener('abort', onAbort);
              if (aborted) {
                lockFile.unlock().catch(() => {}).finally(() => {
                  try {
                    lockFile.close();
                  } catch {
                    // Already closed.
                  }
                });
                return;
              }
              locked = true;
              resolve();
            },
            (err) => {
              signal.removeEventListener('abort', onAbort);
              if (aborted) {
                try {
                  lockFile.close();
                } catch {
                  // Already closed.
                }
                return;
              }
              reject(err);
            },
          );
        });
      } else {
        await lockFile.lock(true);
        locked = true;
      }
      checkAborted(signal);
      return await work();
    } finally {
      if (locked) {
        try {
          await lockFile.unlock();
        } catch {
          // Closing fd also releases OS flock.
        }
        try {
          lockFile.close();
        } catch {
          // Already closed.
        }
      } else if (!deferredCleanup) {
        try {
          lockFile.close();
        } catch {
          // Already closed.
        }
      }
    }
  } finally {
    releaseQueue();
    if (inProcessQueues.get(queueKey) === tail) inProcessQueues.delete(queueKey);
  }
}
