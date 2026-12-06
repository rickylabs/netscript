/**
 * Dependency-free handshake derivation.
 *
 * The generated probe entry imports this module in the bounded probe child, so it must not import
 * anything: the child resolves only the frontend module's own dependency graph.
 *
 * @module
 */

/** Contract family and major declared by one frontend contribution envelope. */
export interface FrontendHandshake {
  /** Contribution family, such as `app` or `devtools`. */
  readonly family: string;
  /** Major version of the family contract. */
  readonly major: number;
}

/** One envelope whose contract could not be read, attributed to its family when readable. */
export interface RejectedFrontendEnvelope {
  /** Position of the envelope in the module's default export. */
  readonly index: number;
  /** Declared family when `contract.family` is a non-empty string, otherwise `null`. */
  readonly family: string | null;
  /** Why the envelope was rejected. */
  readonly message: string;
}

/**
 * Handshakes read from a frontend module, or why the module could not be read at all.
 *
 * A malformed envelope does not discard its valid siblings: it is listed in `rejected`, and the
 * host's family policy decides whether that rejection blocks generation.
 */
export type FrontendHandshakeDerivation =
  | {
    readonly ok: true;
    readonly handshakes: readonly FrontendHandshake[];
    readonly rejected: readonly RejectedFrontendEnvelope[];
  }
  | { readonly ok: false; readonly message: string };

/**
 * Read the contract handshakes from a frontend module namespace.
 *
 * The module's default export must be one contribution envelope or a non-empty array of them.
 * Each envelope must carry `contract: { family, major }`; only those two fields are read. Valid
 * handshakes are de-duplicated and sorted by family, then major.
 */
export function deriveFrontendHandshakes(moduleNamespace: unknown): FrontendHandshakeDerivation {
  if (!isRecord(moduleNamespace) || !Object.hasOwn(moduleNamespace, 'default')) {
    return { ok: false, message: 'The frontend module has no default export.' };
  }
  const exported = moduleNamespace.default;
  const envelopes = Array.isArray(exported) ? exported : [exported];
  if (envelopes.length === 0) {
    return { ok: false, message: 'The frontend module exports an empty envelope list.' };
  }
  const handshakes = new Map<string, FrontendHandshake>();
  const rejected: RejectedFrontendEnvelope[] = [];
  for (const [index, envelope] of envelopes.entries()) {
    const contract = isRecord(envelope) ? envelope.contract : undefined;
    const family = isRecord(contract) ? contract.family : undefined;
    const major = isRecord(contract) ? contract.major : undefined;
    const readableFamily = typeof family === 'string' && family.length > 0 ? family : null;
    if (
      readableFamily === null || typeof major !== 'number' || !Number.isInteger(major) || major < 1
    ) {
      rejected.push({
        index,
        family: readableFamily,
        message:
          `Envelope ${index} does not declare contract { family: string, major: positive integer }.`,
      });
      continue;
    }
    handshakes.set(`${readableFamily}\u0000${major}`, { family: readableFamily, major });
  }
  return {
    ok: true,
    handshakes: sortFrontendHandshakes([...handshakes.values()]),
    rejected,
  };
}

/**
 * Handshakes and sanitized envelopes read from a frontend module in a single probe invocation.
 */
export type FrontendModuleDerivation =
  | {
    readonly ok: true;
    readonly handshakes: readonly FrontendHandshake[];
    readonly rejected: readonly RejectedFrontendEnvelope[];
    readonly envelopes: readonly unknown[];
  }
  | { readonly ok: false; readonly message: string };

/**
 * Read both contract handshakes and JSON-safe contribution envelopes from a frontend module
 * namespace in one pass.
 */
export function deriveFrontendModuleProbe(moduleNamespace: unknown): FrontendModuleDerivation {
  const derived = deriveFrontendHandshakes(moduleNamespace);
  if (!derived.ok) return derived;
  const exported = (moduleNamespace as Readonly<Record<string, unknown>>).default;
  const list = Array.isArray(exported) ? exported : [exported];
  return {
    ok: true,
    handshakes: derived.handshakes,
    rejected: derived.rejected,
    envelopes: list.map((item) => sanitizeEnvelopeValue(item, new WeakSet())),
  };
}

function sanitizeEnvelopeValue(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) return value;
  const kind = typeof value;
  if (kind === 'string' || kind === 'boolean') return value;
  if (kind === 'number') {
    return Number.isFinite(value) ? value : { __nsNonFiniteNumber: String(value) };
  }
  if (kind === 'function' || kind === 'symbol' || kind === 'bigint') return undefined;
  if (Array.isArray(value)) {
    if (seen.has(value)) return undefined;
    seen.add(value);
    return value.map((entry) => sanitizeEnvelopeValue(entry, seen));
  }
  if (kind === 'object') {
    const obj = value as object;
    if (seen.has(obj)) return undefined;
    seen.add(obj);
    const std = Object.getOwnPropertyDescriptor(obj, '~standard');
    if (std && 'value' in std && std.value && typeof std.value === 'object') {
      const stdValue = std.value as Readonly<Record<string, unknown>>;
      const vendor = typeof stdValue.vendor === 'string' ? stdValue.vendor : 'unknown';
      const version = typeof stdValue.version === 'number' ? stdValue.version : 1;
      return { '~standard': { vendor, version } };
    }
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(obj)) {
      const desc = Object.getOwnPropertyDescriptor(obj, key);
      if (!desc || !('value' in desc)) continue;
      const sanitized = sanitizeEnvelopeValue(desc.value, seen);
      if (sanitized !== undefined) out[key] = sanitized;
    }
    return out;
  }
  return undefined;
}

/** Sort handshakes by family (code units), then major. */
export function sortFrontendHandshakes(
  handshakes: readonly FrontendHandshake[],
): readonly FrontendHandshake[] {
  return [...handshakes].sort((left, right) =>
    compareCodeUnits(left.family, right.family) || left.major - right.major
  );
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
