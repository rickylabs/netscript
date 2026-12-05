/**
 * Dependency-free handshake derivation.
 *
 * The bounded probe child imports this module, so it must not import anything: the child runs
 * against the consumer's frozen lock, which need not contain CLI dependencies.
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

/** Handshakes read from a frontend module, or why they could not be read. */
export type FrontendHandshakeDerivation =
  | { readonly ok: true; readonly handshakes: readonly FrontendHandshake[] }
  | { readonly ok: false; readonly message: string };

/**
 * Read the contract handshakes from a frontend module namespace.
 *
 * The module's default export must be one contribution envelope or a non-empty array of them, and
 * each envelope must carry `contract: { family, major }`. Only those two fields are read; the
 * result is de-duplicated and sorted by family, then major.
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
  for (const [index, envelope] of envelopes.entries()) {
    const contract = isRecord(envelope) ? envelope.contract : undefined;
    const family = isRecord(contract) ? contract.family : undefined;
    const major = isRecord(contract) ? contract.major : undefined;
    if (
      typeof family !== 'string' || family.length === 0 || typeof major !== 'number' ||
      !Number.isInteger(major) || major < 1
    ) {
      return {
        ok: false,
        message:
          `Envelope ${index} does not declare contract { family: string, major: positive integer }.`,
      };
    }
    handshakes.set(`${family}\u0000${major}`, { family, major });
  }
  return { ok: true, handshakes: sortFrontendHandshakes([...handshakes.values()]) };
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
