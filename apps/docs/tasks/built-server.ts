/** Request a page of the built server. A server that hangs fails the build after `limitMs`. */
export async function requestPage(address: string, limitMs: number): Promise<string> {
  let response: Response;
  let body: string;
  try {
    response = await fetch(address, { signal: AbortSignal.timeout(limitMs) });
    body = await response.text();
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'TimeoutError')) throw error;
    throw new Error(
      `${address} did not answer within ${
        limitMs / 1000
      } s. Read the output of the server above, ` +
        'and run "deno task build" again.',
    );
  }
  if (!response.ok) {
    throw new Error(
      `${address} answered with status ${response.status}. Correct the error that the server ` +
        'printed above, and run "deno task build" again.',
    );
  }
  return body;
}

/** Stop a process. One that ignores the signal is killed after `graceMs`. */
export async function stopProcess(process: Deno.ChildProcess, graceMs: number): Promise<void> {
  if (!sendSignal(process, 'SIGTERM')) return;
  const timer = setTimeout(() => sendSignal(process, 'SIGKILL'), graceMs);
  await process.status;
  clearTimeout(timer);
}

/** Returns `false` when the process has stopped already. Its own error is the one to report. */
function sendSignal(process: Deno.ChildProcess, signal: Deno.Signal): boolean {
  try {
    process.kill(signal);
    return true;
  } catch {
    return false;
  }
}
