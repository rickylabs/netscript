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
 * The Deno watcher gives the running code 500 ms after sending a stop signal before reloading a
 * changed file. Waiting until one second after the signal lets reloads complete without killing
 * the watcher, while still terminating the watcher on a real stop signal.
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
 * After a stop signal (`SIGINT`/`SIGTERM` on POSIX, `SIGINT`/`SIGBREAK` on Windows), drains the
 * processor runtime, closes the health server and backing store, removes the signal listeners,
 * and ends the watcher with `SIGKILL` after the 1-second reload window when running with
 * `NETSCRIPT_WATCH_MODE=true`. Without watch mode, leaves natural process exit (`0` clean, `1`
 * on teardown failure) and drain timing unchanged.
 */
export function installNotificationsProcessorSignalShutdown(
  targets: NotificationsProcessorShutdownTargets,
): () => void {
  const signals: readonly Deno.Signal[] = Deno.build.os === 'windows'
    ? ['SIGINT', 'SIGBREAK']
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
    let failed = false;
    try {
      await targets.stopRuntime();
    } catch (error) {
      failed = true;
      console.error('[notifications-processor] runtime stop failed:', error);
    } finally {
      removeListeners();
      try {
        await targets.shutdownServer();
      } catch (error) {
        failed = true;
        console.error('[notifications-processor] health server shutdown failed:', error);
      } finally {
        try {
          await targets.closeStore?.();
        } catch (error) {
          failed = true;
          console.error('[notifications-processor] store cleanup failed:', error);
        }
      }
    }
    if (signalAt !== undefined && runsUnderWatcher()) {
      // A file-change reload sends the same signal and replaces the running code within 500 ms.
      // Code still running after one second was asked to stop; SIGKILL ends the Deno watcher,
      // which otherwise outlives Deno.exit and waits for a file change.
      const remaining = signalAt + WATCHER_RELOAD_MS - performance.now();
      if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
      Deno.kill(Deno.pid, 'SIGKILL');
    }
    if (failed) Deno.exitCode = 1;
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
