/**
 * `@netscript/email` — Standalone, provider-neutral email transport port and core outcome
 * contracts for NetScript (RFC 0021). Zero dependency on `@netscript/plugin-notifications-core`.
 *
 * @module
 */

export type { EmailTransportPort } from './src/ports/mod.ts';
export {
  DEFAULT_MAX_EMAIL_ATTACHMENT_BYTES,
  type EmailAddress,
  type EmailAttachment,
  type EmailMessage,
  type EmailMessageStatusRef,
  type EmailMessageStatusResult,
  type EmailSendOptions,
  type EmailSuppressionCheck,
  type EmailTransportOutcome,
  type MessageSensitivity,
  type SecretRef,
  type SecretResolver,
  type TransportCapabilities,
  type TransportClockPort,
  type TransportHealth,
} from './src/domain/types.ts';
