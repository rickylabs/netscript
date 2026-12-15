/**
 * `@netscript/sms` — Standalone, provider-neutral SMS transport port, GSM-7/UCS-2 segment
 * contracts, and outcome types for NetScript (RFC 0021). Zero dependency on
 * `@netscript/plugin-notifications-core`.
 *
 * @module
 */

export type { SmsNumberLookupPort, SmsTransportPort } from './src/ports/mod.ts';
export {
  DEFAULT_MAX_SMS_SEGMENTS,
  type MessageSensitivity,
  type SecretRef,
  type SecretResolver,
  type SmsCategory,
  type SmsDeliveryEvent,
  type SmsMessage,
  type SmsMessageStatusRef,
  type SmsMessageStatusResult,
  type SmsSegmentAnalysis,
  type SmsSendOptions,
  type SmsSuppressionCheck,
  type SmsSuppressionScope,
  type SmsTransportOutcome,
  type TransportCapabilities,
  type TransportClockPort,
  type TransportHealth,
} from './src/domain/types.ts';
