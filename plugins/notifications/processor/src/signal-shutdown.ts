/**
 * Signal-driven shutdown lifecycle for the notifications background processor process.
 *
 * Ensures watched runs (`deno run --watch` with `NETSCRIPT_WATCH_MODE=true`) end the Deno watcher
 * after draining and cleaning up on a stop signal, while letting file-change reloads complete
 * normally and keeping unwatched exit codes and drain times unchanged.
 *
 * @module
 */

/**
 * The Deno watcher gives the running code a 500 ms grace period after sending a stop signal before
 * reloading a changed file. Waiting until one second after the signal lets reloads replace the
 * isolate without killing the watcher, while still terminating the watcher on a real stop signal.
 */
const WATCHER_RELOAD_MS = 1_000;

/** Returns true when the process runs under a Deno watcher (`NETSCRIPT_WATCH_MODE=true`). */
function runsUnderWatcher(): boolean {
  const variable = 'NETSCRIPT_WATCH_MODE';
  return Deno.permissions.querySync({ name: 'env', variable }).state === 'granted' &&
    Deno.env.get(variable) === 'true';
}

/** Targets torn down on a stop signal for the notifications background processor. */
export interface NotificationsProcessorShutdownTargets {
  /** Stop the supervised notification processor loops. */
  readonly stopRuntime: () => Promise<void>;
  /** Shut down the `/health` HTTP server. */
  readonly shutdownServer: () => Promise<void>;
  /** Optional backing-store close callback. */
  readonly closeStore?: () => Promise<void>;
}

/**
 * Installs OS stop-signal handlers for the notifications background processor entrypoint.
 *
 * After a stop signal (`SIGINT`/`SIGTERM` on POSIX, `SIGINT`/`SIGBREAK`/`SIGTERM` on Windows),
 * keeps the guarded listeners installed while draining the processor runtime, shutting down the
 * health server, and closing the backing store so repeated stop signals cannot interrupt cleanup.
 * When running with a readable `NETSCRIPT_WATCH_MODE=true`, waits until at least one second after
 * the signal and ends the Deno watcher with `SIGKILL`. Without watch mode, removes the listeners
 * immediately after cleanup and rethrows any teardown error so the process still exits with code 1
 * even if active handles remain open.
 */
export function installNotificationsProcessorSignalShutdown(
  targets: NotificationsProcessorShutdownTargets,
): () => void {
  const signals: readonly Deno.Signal[] = Deno.build.os === 'windows'
    ? ['SIGINT', 'SIGBREAK', 'SIGTERM']
    : ['SIGINT', 'SIGTERM'];
  const registeredSignals: Array<{ readonly signal: Deno.Signal; readonly handler: () => void }> =
    [];
  let signalAt: number | undefined;

  const removeListeners = (): void => {
    for (const { signal, handler } of registeredSignals) {
      try {
        Deno.removeSignalListener(signal, handler);
      } catch {
        // Ignore platform or already-removed listener errors.
      }
    }
    registeredSignals.length = 0;
  };

  const shutdown = async (): Promise<void> => {
    let firstError: unknown;
    let hasError = false;
    try {
      try {
        await targets.stopRuntime();
      } catch (error) {
        if (!hasError) {
          hasError = true;
          firstError = error;
        }
        console.error('[notifications-processor] runtime stop failed:', error);
      } finally {
        try {
          await targets.shutdownServer();
        } catch (error) {
          if (!hasError) {
            hasError = true;
            firstError = error;
          }
          console.error('[notifications-processor] health server shutdown failed:', error);
        } finally {
          try {
            await targets.closeStore?.();
          } catch (error) {
            if (!hasError) {
              hasError = true;
              firstError = error;
            }
            console.error('[notifications-processor] store cleanup failed:', error);
          }
        }
      }
      if (signalAt !== undefined && runsUnderWatcher()) {
        // A file-change reload sends the same signal with a 500 ms grace period before replacing
        // the isolate. Code still running after one second was asked to stop; SIGKILL ends the
        // Deno watcher, which otherwise outlives Deno.exit and waits for a file change.
        const remaining = signalAt + WATCHER_RELOAD_MS - performance.now();
        if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
        Deno.kill(Deno.pid, 'SIGKILL');
      }
    } finally {
      removeListeners();
    }
    if (hasError) throw firstError;
  };

  for (const sig of signals) {
    const handler = (): void => {
      if (signalAt !== undefined) return;
      const stopping = shutdown();
      // Capture after synchronous teardown start so abort work does not consume the reload wait.
      signalAt = performance.now();
      void stopping;
    };
    try {
      Deno.addSignalListener(sig, handler);
      registeredSignals.push({ signal: sig, handler });
    } catch {
      // Signal unsupported on this platform
    }
  }

  return removeListeners;
}
