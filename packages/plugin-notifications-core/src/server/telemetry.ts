/**
 * Redacted OpenTelemetry instrumentation helper for notifications & push delivery.
 *
 * Strictly forbids raw endpoint URLs, tokens, cryptographic keys, subjects, or message text.
 *
 * @module
 */

import { getTracer, SpanKind, SpanStatusCode, withSpan } from '@netscript/telemetry';
import type { DeliveryOutcome } from '../domain/delivery/types.ts';

/** Telemetry wrapper returned by {@linkcode createNotificationsTelemetry}. */
export interface NotificationsTelemetry {
  readonly traceSend: <T>(
    attrs: {
      readonly tenantKey: string;
      readonly kind: string;
      readonly recipientType: 'principal' | 'capability' | 'topic';
    },
    fn: () => Promise<T>,
  ) => Promise<T>;
  readonly tracePushAttempt: (
    attrs: {
      readonly provider: string;
      readonly deliveryId: string;
      readonly attemptNumber: number;
      readonly ttlSeconds: number;
    },
    fn: () => Promise<DeliveryOutcome>,
  ) => Promise<DeliveryOutcome>;
}

/** Create redacted OpenTelemetry span instrumentation for `@netscript/plugin-notifications`. */
export function createNotificationsTelemetry(
  serviceName: string = 'netscript.notifications',
): NotificationsTelemetry {
  const tracer = getTracer(serviceName);
  return {
    traceSend: async (attrs, fn) => {
      return await withSpan(
        tracer,
        'notifications.send',
        async (span) => {
          try {
            const result = await fn();
            span.setStatus({ code: SpanStatusCode.OK });
            return result;
          } catch (err) {
            span.setStatus({
              code: SpanStatusCode.ERROR,
              message: err instanceof Error ? err.name : 'NotificationSendError',
            });
            throw err;
          }
        },
        {
          kind: SpanKind.INTERNAL,
          attributes: {
            'notifications.tenant_key': attrs.tenantKey,
            'notifications.kind': attrs.kind,
            'notifications.recipient_type': attrs.recipientType,
          },
        },
      );
    },

    tracePushAttempt: async (attrs, fn) => {
      return await withSpan(
        tracer,
        'notifications.push.deliver',
        async (span) => {
          const outcome = await fn();
          span.setAttribute('notifications.outcome.status', outcome.status);
          if ('httpStatus' in outcome && outcome.httpStatus !== undefined) {
            span.setAttribute('http.response.status_code', outcome.httpStatus);
          }
          if ('relayOrigin' in outcome && outcome.relayOrigin !== undefined) {
            span.setAttribute('notifications.relay_origin', outcome.relayOrigin);
          }
          if ('reasonCode' in outcome && outcome.reasonCode !== undefined) {
            span.setAttribute('notifications.outcome.reason_code', outcome.reasonCode);
          }
          if ('reason' in outcome) {
            span.setAttribute('notifications.outcome.reason_code', outcome.reason);
          }
          span.setStatus({
            code: outcome.status === 'accepted' || outcome.status === 'suppressed'
              ? SpanStatusCode.OK
              : SpanStatusCode.ERROR,
          });
          return outcome;
        },
        {
          kind: SpanKind.CLIENT,
          attributes: {
            'notifications.provider': attrs.provider,
            'notifications.delivery_id': attrs.deliveryId,
            'notifications.attempt_number': attrs.attemptNumber,
            'notifications.ttl_seconds': attrs.ttlSeconds,
          },
        },
      );
    },
  };
}
