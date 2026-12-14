/**
 * Internal SMTP wire protocol framing & socket reader for `@netscript/email/smtp`.
 *
 * @module
 */

import { MAX_EMAIL_RESPONSE_BYTES } from '../../domain/types.ts';

/** Minimal bidirectional byte stream representing one SMTP socket connection. */
export interface SmtpConnection {
  readonly read: (buf: Uint8Array) => Promise<number | null>;
  readonly write: (data: Uint8Array) => Promise<number>;
  readonly close: () => void;
  /** Upgrade a plaintext connection to verified TLS (`Deno.startTls`), returning the upgraded handle. */
  readonly startTls?: (hostname: string) => Promise<SmtpConnection>;
}

/** Injectable socket connector allowing deterministic SMTP unit & loopback testing. */
export interface SmtpSocketConnector {
  readonly connect: (params: {
    readonly hostname: string;
    readonly port: number;
    readonly implicitTls: boolean;
    readonly signal?: AbortSignal;
  }) => Promise<SmtpConnection>;
}

/** Parsed SMTP multiline reply (`code` + response lines). */
export interface SmtpReply {
  readonly code: number;
  readonly lines: readonly string[];
}

const MAX_SMTP_REPLY_LINES = 64;

function wrapDenoConn(conn: Deno.Conn): SmtpConnection {
  return {
    read: (buf) => conn.read(buf),
    write: (data) => conn.write(data),
    close: () => {
      try {
        conn.close();
      } catch {
        // Already closed
      }
    },
    startTls: async (hostname: string) => {
      const tlsConn = await Deno.startTls(conn as Deno.TcpConn, { hostname });
      return wrapDenoConn(tlsConn);
    },
  };
}

/** Default Deno TCP/TLS socket connector. */
export const DEFAULT_SMTP_CONNECTOR: SmtpSocketConnector = {
  connect: async ({ hostname, port, implicitTls }) => {
    if (implicitTls) {
      const tlsConn = await Deno.connectTls({ hostname, port });
      return wrapDenoConn(tlsConn);
    }
    const tcpConn = await Deno.connect({ hostname, port });
    return wrapDenoConn(tcpConn);
  },
};

function findCrlf(buf: Uint8Array): number {
  for (let i = 0; i < buf.byteLength - 1; i++) {
    if (buf[i] === 0x0d && buf[i + 1] === 0x0a) return i;
  }
  return -1;
}

/** Race a promise against an `AbortSignal`, removing listeners on settlement. */
export function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

/** Bounded SMTP line/multiline reply reader with STARTTLS plaintext buffer discard. */
export class SmtpLineReader {
  #conn: SmtpConnection;
  #buffer: Uint8Array = new Uint8Array(0);

  constructor(conn: SmtpConnection) {
    this.#conn = conn;
  }

  /**
   * Swap to the upgraded TLS connection AND discard any buffered plaintext bytes received prior
   * to `220 Ready to start TLS` (defends against STARTTLS plaintext command injection).
   */
  upgradeConnection(tlsConn: SmtpConnection): void {
    this.#conn = tlsConn;
    this.#buffer = new Uint8Array(0);
  }

  async writeAll(bytes: Uint8Array, signal: AbortSignal): Promise<void> {
    let offset = 0;
    while (offset < bytes.byteLength) {
      if (signal.aborted) {
        throw signal.reason ?? new DOMException('Aborted', 'AbortError');
      }
      const n = await withAbort(this.#conn.write(bytes.subarray(offset)), signal);
      if (n <= 0) throw new Error('smtp_write_zero');
      offset += n;
    }
  }

  async readReply(signal: AbortSignal): Promise<SmtpReply> {
    const lines: string[] = [];
    let totalBytes = 0;
    let finalCode = 0;

    while (true) {
      const line = await this.#readLine(signal);
      totalBytes += line.length + 2;
      if (totalBytes > MAX_EMAIL_RESPONSE_BYTES || lines.length >= MAX_SMTP_REPLY_LINES) {
        throw new Error('smtp_reply_too_large');
      }
      if (line.length < 3 || !/^\d{3}/.test(line)) {
        throw new Error('smtp_malformed_reply');
      }
      const code = Number.parseInt(line.slice(0, 3), 10);
      const sep = line[3] ?? ' ';
      lines.push(line.slice(4));
      finalCode = code;
      if (sep === ' ') {
        return { code: finalCode, lines };
      }
      if (sep !== '-') {
        throw new Error('smtp_malformed_reply');
      }
    }
  }

  async #readLine(signal: AbortSignal): Promise<string> {
    const chunk = new Uint8Array(4096);
    while (true) {
      const crlfIdx = findCrlf(this.#buffer);
      if (crlfIdx >= 0) {
        const lineBytes = this.#buffer.subarray(0, crlfIdx);
        this.#buffer = this.#buffer.subarray(crlfIdx + 2);
        return new TextDecoder().decode(lineBytes);
      }
      if (this.#buffer.byteLength > MAX_EMAIL_RESPONSE_BYTES) {
        throw new Error('smtp_reply_too_large');
      }
      const n = await withAbort(this.#conn.read(chunk), signal);
      if (n === null) {
        throw new Error('smtp_eof');
      }
      const next = new Uint8Array(this.#buffer.byteLength + n);
      next.set(this.#buffer, 0);
      next.set(chunk.subarray(0, n), this.#buffer.byteLength);
      this.#buffer = next;
    }
  }
}
