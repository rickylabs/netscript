import {
  CommandRelayError,
  type CommandRelayFailureClass,
} from '@netscript/service/commands/relay';

/** Status of an oRPC error that carries its code but no HTTP response. */
const STATUS_BY_CODE: Readonly<Record<string, number>> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  UNPROCESSABLE_CONTENT: 422,
  VALIDATION_ERROR: 422,
  TOO_MANY_REQUESTS: 429,
  SERVICE_UNAVAILABLE: 503,
};

/**
 * Describe a failed call of the workers API to the relay, without its message or cause.
 *
 * A failure is named only when the API certainly did not take the command. Every other error, such
 * as a timeout, a lost connection or an answer of a proxy, may hide an accepted command. It becomes
 * `timeout`: the relay then keeps the command and sends it again under the same key.
 */
export function workerCommandFailure(error: unknown): CommandRelayError {
  return error instanceof CommandRelayError ? error : new CommandRelayError(classify(error));
}

function classify(error: unknown): CommandRelayFailureClass {
  switch (httpStatus(error)) {
    case 400:
    case 422:
      return 'rejected';
    case 401:
    case 403:
      return 'misconfigured';
    case 404:
    case 429:
      return 'unavailable';
    case 503:
      // The API declares this error for a job it cannot check. A proxy answers 503 as well, also
      // after it lost an API that had already taken the command.
      return field(error, 'defined') === true && field(error, 'code') === 'SERVICE_UNAVAILABLE'
        ? 'unavailable'
        : 'timeout';
    default:
      return 'timeout';
  }
}

function httpStatus(error: unknown): number | undefined {
  const status = field(error, 'status') ?? field(field(error, 'response'), 'status');
  if (typeof status === 'number') return status;
  const code = field(error, 'code');
  return typeof code === 'string' && Object.hasOwn(STATUS_BY_CODE, code)
    ? STATUS_BY_CODE[code]
    : undefined;
}

function field(value: unknown, name: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, name) : undefined;
}
