import { errors as joseErrors } from 'jose';

/** Machine-readable classification for WorkOS infrastructure unavailability. */
export type WorkosUnavailableCode =
  | 'workos_jwks_unavailable'
  | 'workos_provider_unavailable'
  | 'workos_refresh_unavailable';

/**
 * Raised when a WorkOS API or JWKS dependency is unavailable so service auth middleware can fail
 * with HTTP 503 instead of returning HTTP 401 with raw upstream diagnostics.
 */
export class WorkosProviderUnavailableError extends Error {
  /** Stable, identifier-free failure code. */
  readonly code: WorkosUnavailableCode;

  /** Creates a sanitized WorkOS unavailability error. */
  constructor(code: WorkosUnavailableCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'WorkosProviderUnavailableError';
    this.code = code;
  }
}

/** True when `jose` rejected the JWT because it is expired. */
export function isJoseExpiredError(error: unknown): boolean {
  return error instanceof joseErrors.JWTExpired;
}

/**
 * True when `jose` rejected the token itself (signature, claims, algorithm, format, or unknown
 * key id) rather than failing to reach or parse the remote JWKS endpoint.
 */
export function isJoseValidationError(error: unknown): boolean {
  return error instanceof joseErrors.JWTExpired ||
    error instanceof joseErrors.JWTInvalid ||
    error instanceof joseErrors.JWTClaimValidationFailed ||
    error instanceof joseErrors.JWSSignatureVerificationFailed ||
    error instanceof joseErrors.JWSInvalid ||
    error instanceof joseErrors.JWKSNoMatchingKey ||
    error instanceof joseErrors.JWKSMultipleMatchingKeys ||
    error instanceof joseErrors.JOSEAlgNotAllowed;
}

/** True when WorkOS responded with HTTP 404 (`NotFoundException`). */
export function isWorkosNotFoundError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  if (Reflect.get(error, 'status') === 404) return true;
  return error instanceof Error && error.name === 'NotFoundException';
}

/**
 * True when WorkOS `revokeSession` reports that the session is already missing or ended.
 *
 * WorkOS documents 400 on invalid/ended session revocation and may return 404 for unknown
 * sessions; both mean the session can no longer be used upstream.
 */
export function isWorkosSessionAlreadyEndedError(error: unknown): boolean {
  if (isWorkosNotFoundError(error)) return true;
  if (typeof error !== 'object' || error === null) return false;
  const status = Reflect.get(error, 'status');
  if (status !== 400 && status !== 422) return false;
  const code = String(Reflect.get(error, 'code') ?? '').toLowerCase();
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  return code.includes('session_not_found') ||
    code.includes('session_already') ||
    code.includes('session_ended') ||
    code.includes('session_expired') ||
    code.includes('session_revoked') ||
    /session.*(already|ended|expired|revoked|not found|inactive)/i.test(message) ||
    /(already|ended|expired|revoked|not found).*session/i.test(message);
}
