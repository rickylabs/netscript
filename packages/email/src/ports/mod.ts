/**
 * Standalone provider-neutral email transport port (RFC 0021 §4.3).
 *
 * Uses readonly arrow-function properties to prevent TypeScript method-parameter bivariance.
 *
 * @module
 */

import type {
  EmailMessage,
  EmailMessageStatusRef,
  EmailMessageStatusResult,
  EmailSendOptions,
  EmailTransportOutcome,
  TransportCapabilities,
  TransportHealth,
} from '../domain/types.ts';

/** Standalone email transport port implemented by SMTP, Resend, Bird, and app-defined adapters. */
export interface EmailTransportPort {
  readonly provider: string;
  readonly routeIdentity: string;
  readonly capabilities: TransportCapabilities;
  readonly send: (
    message: EmailMessage,
    options?: EmailSendOptions,
  ) => Promise<EmailTransportOutcome>;
  readonly getMessageStatus: (
    ref: EmailMessageStatusRef,
    options?: EmailSendOptions,
  ) => Promise<EmailMessageStatusResult>;
  readonly health?: (options?: EmailSendOptions) => Promise<TransportHealth>;
}
