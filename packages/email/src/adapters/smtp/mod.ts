/**
 * Pure-Deno TLS/STARTTLS RFC 5321/5322/3207/4954 SMTP email transport adapter
 * (`@netscript/email/smtp`, RFC 0021 §4.3).
 *
 * Zero npm runtime dependencies. Production adapter enforces TLS-only (`implicit_tls` or
 * `starttls`); plaintext localhost SMTP is isolated exclusively in `@netscript/email/testing`.
 *
 * @module
 */

import {
  composeTimeoutSignal,
  createSystemTransportClock,
  resolveSecretOrFail,
  uint8ArrayToBase64,
} from '../../domain/http.ts';
import type {
  EmailMessage,
  EmailMessageStatusRef,
  EmailMessageStatusResult,
  EmailSendOptions,
  EmailSuppressionCheck,
  EmailTransportOutcome,
  SecretRef,
  SecretResolver,
  TransportCapabilities,
  TransportClockPort,
} from '../../domain/types.ts';
import { deriveRouteIdentity, validateEmailMessagePreHandoff } from '../../domain/validation.ts';
import type { EmailTransportPort } from '../../ports/mod.ts';
import { buildRfc5322MimeMessage } from './mime.ts';
import {
  DEFAULT_SMTP_CONNECTOR,
  type SmtpConnection,
  SmtpLineReader,
  type SmtpReply,
  type SmtpSocketConnector,
} from './protocol.ts';

export { buildRfc5322MimeMessage, type BuiltRfc5322MimeMessage } from './mime.ts';
export type { SmtpConnection, SmtpSocketConnector } from './protocol.ts';

/** SMTP AUTH credentials using a {@linkcode SecretRef} password. */
export interface SmtpAuthConfig {
  readonly username: string;
  readonly password: SecretRef;
}

/** Options constructing {@linkcode createSmtpEmailTransport}. */
export interface SmtpEmailTransportOptions {
  readonly host: string;
  readonly port: number;
  /** Production SMTP strictly requires `'implicit_tls'` (465) or `'starttls'` (587/2525). */
  readonly security: 'implicit_tls' | 'starttls';
  readonly auth?: SmtpAuthConfig;
  readonly secrets?: SecretResolver;
  /** EHLO client hostname (default `'netscript.local'`). */
  readonly ehloDomain?: string;
  readonly verifiedFromDomains?: readonly string[];
  readonly allowUnverifiedFromDomain?: boolean;
  readonly maxAttachmentBytes?: number;
  readonly suppressionCheck?: EmailSuppressionCheck;
  readonly clock?: TransportClockPort;
  readonly connector?: SmtpSocketConnector;
  /** TCP/TLS connect timeout in ms (default `10_000`). */
  readonly connectTimeoutMs?: number;
  /** Per-command reply timeout in ms (default `15_000`). */
  readonly commandTimeoutMs?: number;
  /** DATA body transfer timeout in ms (default `60_000`). */
  readonly dataTransferTimeoutMs?: number;
  /** Post-DATA terminator reply timeout in ms (default `30_000`, configurable up to `600_000`). */
  readonly postDataReplyTimeoutMs?: number;
}

const SMTP_CAPABILITIES: TransportCapabilities = {
  providerIdempotencyKey: false,
  statusReadback: false,
  signedWebhooks: false,
};

/** Internal shared SMTP factory supporting loopback plaintext ONLY when called from `./testing`. */
export function createSmtpTransportInternal(
  options: SmtpEmailTransportOptions & { readonly allowPlaintextLoopbackForTesting?: boolean },
): EmailTransportPort {
  const provider = 'smtp';
  const clock = options.clock ?? createSystemTransportClock();
  const connector = options.connector ?? DEFAULT_SMTP_CONNECTOR;
  const ehloDomain = (options.ehloDomain ?? 'netscript.local').replace(/[\r\n\0\s]/g, '');
  const connectTimeoutMs = Math.max(500, options.connectTimeoutMs ?? 10_000);
  const commandTimeoutMs = Math.max(500, options.commandTimeoutMs ?? 15_000);
  const dataTransferTimeoutMs = Math.max(1_000, options.dataTransferTimeoutMs ?? 60_000);
  const postDataReplyTimeoutMs = Math.min(
    600_000,
    Math.max(1_000, options.postDataReplyTimeoutMs ?? 30_000),
  );
  const encoder = new TextEncoder();

  const hostLower = options.host.trim().toLowerCase();
  const routeBase = `${provider}:${hostLower}:${options.port}`;
  let cachedRouteIdentity = `${routeBase}:anon`;
  const routeIdentityReady = deriveRouteIdentity(
    provider,
    `${hostLower}:${options.port}`,
    options.auth?.username ?? 'anon',
  ).then((id) => {
    cachedRouteIdentity = id;
    return id;
  });

  const isPlaintextLoopback = options.allowPlaintextLoopbackForTesting === true;

  return {
    provider,
    get routeIdentity(): string {
      return cachedRouteIdentity;
    },
    capabilities: SMTP_CAPABILITIES,
    send: async (
      message: EmailMessage,
      sendOptions?: EmailSendOptions,
    ): Promise<EmailTransportOutcome> => {
      const routeIdentity = await routeIdentityReady;
      const now = clock.now();

      if (
        !isPlaintextLoopback && options.security !== 'implicit_tls' &&
        options.security !== 'starttls'
      ) {
        return {
          status: 'invalid_config',
          provider,
          routeIdentity,
          reasonCode: 'tls_required',
          preHandoff: true,
          rejectedBy: 'local',
          retryable: false,
        };
      }

      const precheck = await validateEmailMessagePreHandoff(message, {
        provider,
        routeIdentity,
        now,
        verifiedFromDomains: options.verifiedFromDomains,
        allowUnverifiedFromDomain: options.allowUnverifiedFromDomain,
        maxAttachmentBytes: options.maxAttachmentBytes,
        suppressionCheck: options.suppressionCheck,
        signal: sendOptions?.signal,
      });
      if (!precheck.ok) return precheck.outcome;

      let authPassword: string | undefined;
      if (options.auth) {
        if (!options.secrets) {
          return {
            status: 'invalid_config',
            provider,
            routeIdentity,
            reasonCode: 'missing_secret',
            preHandoff: true,
            rejectedBy: 'local',
            retryable: false,
          };
        }
        const resolved = await resolveSecretOrFail(options.auth.password, options.secrets, {
          provider,
          routeIdentity,
          signal: sendOptions?.signal,
        });
        if (!resolved.ok) return resolved.outcome;
        authPassword = resolved.secret;
      }

      const mime = await buildRfc5322MimeMessage({
        envelope: precheck.envelope,
        attachments: message.attachments,
        now,
      });

      let conn: SmtpConnection | undefined;
      let terminatorWriteStarted = false;

      const runPhase = async <T>(
        timeoutMs: number,
        fn: (signal: AbortSignal) => Promise<T>,
      ): Promise<T> => {
        const composed = composeTimeoutSignal(sendOptions?.signal, timeoutMs);
        try {
          return await fn(composed.signal);
        } finally {
          composed.cleanup();
        }
      };

      const sendCommand = async (reader: SmtpLineReader, cmd: string): Promise<SmtpReply> =>
        await runPhase(commandTimeoutMs, async (sig) => {
          await reader.writeAll(encoder.encode(`${cmd}\r\n`), sig);
          return await reader.readReply(sig);
        });

      const classifySmtpError = (
        code: number,
      ): EmailTransportOutcome => {
        if (code === 535 || code === 530 || code === 534) {
          return {
            status: 'invalid_config',
            provider,
            routeIdentity,
            reasonCode: 'auth_failed',
            preHandoff: true,
            rejectedBy: 'provider',
            retryable: false,
            smtpCode: code,
          };
        }
        if (code >= 400 && code < 500) {
          return {
            status: 'transient_error',
            provider,
            routeIdentity,
            reasonCode: 'smtp_tempfail',
            preHandoff: true,
            rejectedBy: 'provider',
            retryable: true,
            holdScope: 'message',
            smtpCode: code,
          };
        }
        return {
          status: 'failed',
          provider,
          routeIdentity,
          reasonCode: 'provider_rejected',
          preHandoff: true,
          rejectedBy: 'provider',
          retryable: false,
          smtpCode: code,
        };
      };

      try {
        conn = await runPhase(connectTimeoutMs, (sig) =>
          connector.connect({
            hostname: options.host,
            port: options.port,
            implicitTls: !isPlaintextLoopback && options.security === 'implicit_tls',
            signal: sig,
          }));

        const reader = new SmtpLineReader(conn);
        const greeting = await runPhase(commandTimeoutMs, (sig) => reader.readReply(sig));
        if (greeting.code !== 220) {
          return classifySmtpError(greeting.code);
        }

        let ehlo = await sendCommand(reader, `EHLO ${ehloDomain}`);
        if (ehlo.code !== 250) {
          return classifySmtpError(ehlo.code);
        }

        // Mandatory STARTTLS upgrade in starttls mode (refuse if server does not advertise STARTTLS)
        if (!isPlaintextLoopback && options.security === 'starttls') {
          const hasStartTls = ehlo.lines.some((l) => l.trim().toUpperCase().startsWith('STARTTLS'));
          if (!hasStartTls || typeof conn.startTls !== 'function') {
            return {
              status: 'invalid_config',
              provider,
              routeIdentity,
              reasonCode: 'tls_required',
              preHandoff: true,
              rejectedBy: 'provider',
              retryable: false,
            };
          }
          const stReply = await sendCommand(reader, 'STARTTLS');
          if (stReply.code !== 220) {
            return {
              status: 'invalid_config',
              provider,
              routeIdentity,
              reasonCode: 'tls_required',
              preHandoff: true,
              rejectedBy: 'provider',
              retryable: false,
              smtpCode: stReply.code,
            };
          }
          const upgraded = await runPhase(connectTimeoutMs, () => conn!.startTls!(options.host));
          conn = upgraded;
          // SECURITY: discard any pre-TLS buffered plaintext before issuing fresh EHLO
          reader.upgradeConnection(upgraded);
          ehlo = await sendCommand(reader, `EHLO ${ehloDomain}`);
          if (ehlo.code !== 250) {
            return classifySmtpError(ehlo.code);
          }
        }

        // SMTP AUTH (PLAIN preferred, LOGIN fallback)
        if (options.auth && authPassword !== undefined) {
          const authLine = ehlo.lines.find((l) => l.trim().toUpperCase().startsWith('AUTH ')) ?? '';
          const mechs = authLine.toUpperCase();
          if (mechs.includes('PLAIN') || !mechs.includes('LOGIN')) {
            const token = uint8ArrayToBase64(
              encoder.encode(`\u0000${options.auth.username}\u0000${authPassword}`),
            );
            const authReply = await sendCommand(reader, `AUTH PLAIN ${token}`);
            if (authReply.code !== 235) {
              return classifySmtpError(authReply.code);
            }
          } else {
            const r1 = await sendCommand(reader, 'AUTH LOGIN');
            if (r1.code !== 334) return classifySmtpError(r1.code);
            const r2 = await sendCommand(
              reader,
              uint8ArrayToBase64(encoder.encode(options.auth.username)),
            );
            if (r2.code !== 334) return classifySmtpError(r2.code);
            const r3 = await sendCommand(
              reader,
              uint8ArrayToBase64(encoder.encode(authPassword)),
            );
            if (r3.code !== 235) return classifySmtpError(r3.code);
          }
        }

        const mailFrom = await sendCommand(reader, `MAIL FROM:<${precheck.envelope.from.email}>`);
        if (mailFrom.code !== 250) return classifySmtpError(mailFrom.code);

        // All-or-nothing RCPT TO across to/cc/bcc: RSET on any refusal before DATA!
        const allRecipients = [
          ...precheck.envelope.to,
          ...precheck.envelope.cc,
          ...precheck.envelope.bcc,
        ];
        for (const recipient of allRecipients) {
          const rcpt = await sendCommand(reader, `RCPT TO:<${recipient.email}>`);
          if (rcpt.code !== 250 && rcpt.code !== 251) {
            await sendCommand(reader, 'RSET').catch(() => {});
            return classifySmtpError(rcpt.code);
          }
        }

        const dataInit = await sendCommand(reader, 'DATA');
        if (dataInit.code !== 354) return classifySmtpError(dataInit.code);

        // Phase 1: transmit MIME body (before final terminator)
        const bodyBytes = encoder.encode(mime.dotStuffedData);
        await runPhase(dataTransferTimeoutMs, (sig) => reader.writeAll(bodyBytes, sig));

        // Phase 2 (conservative boundary): initiate final `\r\n.\r\n` terminator transmission
        terminatorWriteStarted = true;
        const terminatorBytes = encoder.encode('\r\n.\r\n');
        await runPhase(dataTransferTimeoutMs, (sig) => reader.writeAll(terminatorBytes, sig));

        // Phase 3: await final post-DATA reply
        const finalReply = await runPhase(postDataReplyTimeoutMs, (sig) => reader.readReply(sig));
        await sendCommand(reader, 'QUIT').catch(() => {});

        if (finalReply.code === 250) {
          return {
            status: 'provider_accepted',
            provider,
            routeIdentity,
            providerMessageId: mime.messageId,
            idempotencyKey: message.idempotencyKey,
            acceptedAt: clock.now(),
            smtpCode: 250,
          };
        }
        return classifySmtpError(finalReply.code);
      } catch {
        if (terminatorWriteStarted) {
          return {
            status: 'ambiguous',
            provider,
            routeIdentity,
            idempotencyKey: message.idempotencyKey,
            reasonCode: 'smtp_post_data_disconnect',
            preHandoff: false,
            retryPolicy: 'manual_or_webhook_only',
            clientMessageId: mime.messageId,
          };
        }
        return {
          status: 'transient_error',
          provider,
          routeIdentity,
          reasonCode: 'network_pre_handoff',
          preHandoff: true,
          rejectedBy: 'local',
          retryable: true,
          holdScope: 'message',
        };
      } finally {
        conn?.close();
      }
    },
    getMessageStatus: (ref: EmailMessageStatusRef): Promise<EmailMessageStatusResult> =>
      Promise.resolve({
        provider,
        providerMessageId: ref.providerMessageId,
        status: 'unsupported',
      }),
  };
}

/** Create a production TLS-only SMTP {@linkcode EmailTransportPort} (RFC 0021 §4.3). */
export function createSmtpEmailTransport(
  options: SmtpEmailTransportOptions,
): EmailTransportPort {
  if (options.security !== 'implicit_tls' && options.security !== 'starttls') {
    throw new RangeError(
      'Production SMTP transport requires security "implicit_tls" or "starttls".',
    );
  }
  return createSmtpTransportInternal(options);
}
