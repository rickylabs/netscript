/**
 * Provider-neutral SMS transport and number-lookup ports (`@netscript/sms`, RFC 0021 §4.4).
 *
 * @module
 */

import type {
  SmsMessage,
  SmsMessageStatusRef,
  SmsMessageStatusResult,
  SmsSendOptions,
  SmsTransportOutcome,
  TransportCapabilities,
  TransportHealth,
} from '../domain/types.ts';

/** Provider-neutral Layer 1 SMS transport port (RFC 0021 §4.4). */
export interface SmsTransportPort {
  readonly provider: string;
  readonly routeIdentity: string;
  readonly capabilities: TransportCapabilities;
  readonly send: (
    message: SmsMessage,
    options?: SmsSendOptions,
  ) => Promise<SmsTransportOutcome>;
  readonly getMessageStatus: (
    ref: SmsMessageStatusRef,
    options?: SmsSendOptions,
  ) => Promise<SmsMessageStatusResult>;
  readonly health?: (options?: SmsSendOptions) => Promise<TransportHealth>;
}

/** Optional carrier/line-type lookup port for pre-issuance SMS pumping protection. */
export interface SmsNumberLookupPort {
  readonly lookup: (
    e164Phone: string,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<
    | {
      readonly valid: true;
      readonly lineType?: 'mobile' | 'landline' | 'voip' | 'unknown';
      readonly countryCode?: string;
    }
    | { readonly valid: false; readonly reason: string }
  >;
}
