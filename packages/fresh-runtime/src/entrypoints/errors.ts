/**
 * HTTP errors for route dispatch and application error pages.
 *
 * @module
 */

const messages: Readonly<Record<number, string>> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  500: 'Internal Server Error',
};

/** An error with an HTTP response status. */
export class HttpError extends Error {
  /** Status to send to the client. */
  readonly status: number;

  /** Use the standard message for common statuses unless the caller supplies one. */
  constructor(status: number, message?: string) {
    super(message ?? messages[status] ?? `HTTP ${status}`);
    this.name = 'HttpError';
    this.status = status;
  }
}

/** No route matched the request. */
export class NotFoundError extends HttpError {
  /** Create an HTTP 404 error. */
  constructor(message?: string) {
    super(404, message);
    this.name = 'NotFoundError';
  }
}

/** A route matched the path but does not support the request method. */
export class MethodNotAllowedError extends HttpError {
  /** Methods to include in the Allow response header. */
  readonly allowed: readonly string[];

  /** Create an HTTP 405 error with the route's supported methods. */
  constructor(allowed: readonly string[], message?: string) {
    super(405, message);
    this.name = 'MethodNotAllowedError';
    this.allowed = allowed;
  }
}
