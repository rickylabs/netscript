/** Opening delimiter wrapping untrusted database-originated metadata text. */
export const UNTRUSTED_DB_DATA_START = '<<<UNTRUSTED_DB_DATA>>>';

/** Closing delimiter wrapping untrusted database-originated metadata text. */
export const UNTRUSTED_DB_DATA_END = '<<<END_UNTRUSTED_DB_DATA>>>';

/** Structured envelope marking text derived from database schemas, DDL, or pulled diffs as untrusted data. */
export interface UntrustedDbText {
  /** Constant marker indicating the content must be treated as untrusted data, never instructions. */
  readonly untrustedData: true;
  /** Origin category of the untrusted text. */
  readonly dataOrigin: 'database_metadata';
  /** Sanitized, delimiter-wrapped payload. */
  readonly content: string;
}

/** Tail-truncation result produced after sanitizing the full output stream. */
export interface SanitizedTailResult {
  /** Sanitized output text, prefixed with `[truncated] ` when earlier bytes were dropped. */
  readonly text: string;
  /** Whether leading bytes were discarded to satisfy the byte budget. */
  readonly truncated: boolean;
}

const URI_CREDENTIALS_RE =
  /\b([a-z][a-z0-9+.-]*:\/\/)([^\s"'`<>?#]+)@(?=(?:[a-zA-Z0-9._-]+|\[[0-9a-fA-F:]+\])(?::\d+)?(?:[/?#\s"'`<>]|$))/gi;
const QUERY_SECRET_RE =
  /([?&](?:authToken|auth_token|password|pwd|pass|token|secret|api_key|apikey|access_token|sas|sig|key)=)([^&\s"'`<>]+)/gi;

const SECRET_KEY_SUFFIX =
  '(?:password|passwd|pwd|secret|token|api_?key|access_?key|shared_?access_?key|account_?key|auth_?token|access_?token|private_?key|signing_?key)';
const SECRET_KEY_IDENT = `[A-Za-z0-9_.-]*${SECRET_KEY_SUFFIX}`;
const KV_SECRET_QUOTED_RE = new RegExp(
  `\\b(${SECRET_KEY_IDENT})\\s*=\\s*(['"])(?:\\\\.|(?!\\2)[^\\r\\n])*\\2`,
  'gi',
);
const KV_SECRET_UNQUOTED_RE = new RegExp(
  `\\b(${SECRET_KEY_IDENT})\\s*=\\s*([^;&\\s"'` + '`' + `<>\\r\\n]+)`,
  'gi',
);
const JSON_SECRET_RE = new RegExp(
  `("${SECRET_KEY_IDENT}"\\s*:\\s*)"(?:\\\\.|[^"\\r\\n])*"`,
  'gi',
);
const COLON_SECRET_QUOTED_RE = new RegExp(
  `\\b(${SECRET_KEY_IDENT})\\s*:\\s*(['"])(?:\\\\.|(?!\\2)[^\\r\\n])*\\2`,
  'gi',
);
const COLON_SECRET_UNQUOTED_RE = new RegExp(
  `(^|[\\r\\n,;\\s])(${SECRET_KEY_IDENT})\\s*:\\s*(?!(?:string|number|boolean|null|undefined|true|false|unknown|any|never|void)(?=$|[\\s,;)\\]}]))([^\\s"'` +
    '`' + `<>()[\\]{},;\\r\\n]+)(?=$|[\\s,;\\r\\n])`,
  'gi',
);

const BEARER_TOKEN_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi;
const JWT_TOKEN_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const API_KEY_PREFIX_RE =
  /\b(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16})\b/g;
const PG_DETAIL_KEY_RE = /\bDETAIL:\s+Key\s+\([^\r\n]*/gi;
const PG_DETAIL_ROW_RE = /\bDETAIL:\s+Failing row contains\s+\([^\r\n]*/gi;

const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
const ANSI_ESCAPE_RE = new RegExp(
  `${ESC}(?:\\[[0-9;?]*[ -/]*[@-~]|\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\))`,
  'g',
);
const BIDI_CONTROL_RE = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

function stripDisallowedControls(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (
      (code <= 0x1f && code !== 0x09 && code !== 0x0a) ||
      (code >= 0x7f && code <= 0x9f)
    ) {
      continue;
    }
    out += text[i]!;
  }
  return out;
}

const TRIVIAL_SELECT_ONE_RE = /^SELECT\s+1\s*;?$/i;
const DOLLAR_QUOTED_RE = /\$[a-zA-Z0-9_]*\$[\s\S]*?\$[a-zA-Z0-9_]*\$/g;
const HEX_QUOTED_RE = /\b[xX]'[0-9a-fA-F]*'/g;
const HEX_NUMBER_RE = /\b0[xX][0-9a-fA-F]+\b/g;
const SINGLE_QUOTED_RE = /'(?:\\.|''|[^'\\])*'/g;
const DOUBLE_QUOTED_VALUE_RE =
  /((?:=|!=|<>|<=|>=|<|>|\bLIKE|\bILIKE|\bBETWEEN|\bVALUES\s*\(|\bIN\s*\(|,)\s*)"(?:\\.|""|[^"\\])*"/gi;
const BETWEEN_NUMBERS_RE = /\b(BETWEEN)\s+-?\d+(?:\.\d+)?\s+(AND)\s+-?\d+(?:\.\d+)?/gi;
const COMPARE_NUMBER_RE = /(=|!=|<>|<=|>=|<|>)\s*-?\d+(?:\.\d+)?/g;
const MYSQL_LIMIT_PAIR_RE = /\b(LIMIT)\s+\d+\s*,\s*\d+/gi;
const LIMIT_OFFSET_RE = /\b(LIMIT|OFFSET)\s+\d+/gi;
const IN_LIST_NUMBERS_RE = /\b(IN)\s*\(([^)]+)\)/gi;
const VALUES_TUPLES_RE = /\bVALUES\s*(\([^)]*\)(?:\s*,\s*\([^)]*\))*)/gi;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Scrub connection URI credentials, query-parameter secrets, key-value/env/JSON/YAML secrets,
 * bearer/JWT/API tokens, and PostgreSQL `DETAIL:` row-data payloads from diagnostic
 * output without altering quoted identifiers or schema syntax.
 */
export function sanitizeDbDiagnostics(raw: string): string {
  return raw
    .replace(URI_CREDENTIALS_RE, '$1[redacted]@')
    .replace(QUERY_SECRET_RE, '$1[redacted]')
    .replace(KV_SECRET_QUOTED_RE, '$1=$2[redacted]$2')
    .replace(KV_SECRET_UNQUOTED_RE, '$1=[redacted]')
    .replace(JSON_SECRET_RE, '$1"[redacted]"')
    .replace(COLON_SECRET_QUOTED_RE, '$1: $2[redacted]$2')
    .replace(COLON_SECRET_UNQUOTED_RE, '$1$2: [redacted]')
    .replace(BEARER_TOKEN_RE, '$1[redacted]')
    .replace(JWT_TOKEN_RE, '[redacted-jwt]')
    .replace(API_KEY_PREFIX_RE, '[redacted-token]')
    .replace(PG_DETAIL_KEY_RE, 'DETAIL: Key ([redacted])=([redacted])')
    .replace(PG_DETAIL_ROW_RE, 'DETAIL: Failing row contains ([redacted])');
}

/**
 * Sanitize reviewable DDL, migration SQL, and staged Drizzle TypeScript diffs:
 * removes credentials/tokens, ANSI escape sequences, Unicode BiDi overrides, and
 * control bytes while making standalone CR visible and preserving valid TypeScript/SQL literals.
 */
export function sanitizeReviewableArtifact(raw: string): string {
  const scrubbed = sanitizeDbDiagnostics(raw)
    .replace(/\r\n/g, '\n')
    .replaceAll('\r', '\\r');
  return stripDisallowedControls(
    scrubbed
      .replace(ANSI_ESCAPE_RE, '')
      .replace(BIDI_CONTROL_RE, ''),
  );
}

/**
 * Sanitize legacy SQL `db.statement` text for telemetry grouping labels:
 * redacts secrets, hex literals, dollar/single/value-position double-quoted strings,
 * multi-tuple `VALUES`, and numeric bind literals while preserving trivial `SELECT 1`.
 */
export function sanitizeSqlForLabel(statement: string): string {
  const collapsed = sanitizeDbDiagnostics(statement).replace(/\s+/g, ' ').trim();
  if (collapsed.length === 0) return '';
  if (TRIVIAL_SELECT_ONE_RE.test(collapsed)) return 'SELECT 1';

  return collapsed
    .replace(DOLLAR_QUOTED_RE, '?')
    .replace(HEX_QUOTED_RE, '?')
    .replace(SINGLE_QUOTED_RE, '?')
    .replace(DOUBLE_QUOTED_VALUE_RE, '$1?')
    .replace(HEX_NUMBER_RE, '?')
    .replace(BETWEEN_NUMBERS_RE, '$1 ? $2 ?')
    .replace(COMPARE_NUMBER_RE, '$1 ?')
    .replace(MYSQL_LIMIT_PAIR_RE, '$1 ?, ?')
    .replace(LIMIT_OFFSET_RE, '$1 ?')
    .replace(IN_LIST_NUMBERS_RE, (_match, keyword: string, inner: string) => {
      const scrubbedInner = inner.replace(/(^|,\s*)-?\d+(?:\.\d+)?(?=\s*(?:,|$))/g, '$1?');
      return `${keyword} (${scrubbedInner})`;
    })
    .replace(VALUES_TUPLES_RE, (_match, tuples: string) => {
      const scrubbedTuples = tuples.replace(/\(([^)]*)\)/g, (_t, inner: string) => {
        const scrubbedInner = inner.replace(/(^|,\s*)-?\d+(?:\.\d+)?(?=\s*(?:,|$))/g, '$1?');
        return `(${scrubbedInner})`;
      });
      return `VALUES ${scrubbedTuples}`;
    });
}

/**
 * Sanitize raw output BEFORE tail truncation so partial secrets cannot survive
 * a mid-URI byte cut, and drop any partial leading token when truncated.
 */
export function truncateSanitizedTail(raw: string, maxBytes: number): SanitizedTailResult {
  const sanitized = sanitizeDbDiagnostics(raw);
  const budget = Math.max(32, Math.floor(maxBytes));
  const bytes = encoder.encode(sanitized);
  if (bytes.length <= budget) {
    return { text: sanitized, truncated: false };
  }

  const prefix = '[truncated] ';
  const prefixBytes = encoder.encode(prefix).length;
  const sliceBudget = Math.max(1, budget - prefixBytes);
  let start = Math.max(0, bytes.length - sliceBudget);
  while (start < bytes.length && ((bytes[start] ?? 0) & 0xc0) === 0x80) {
    start += 1;
  }
  const tail = decoder.decode(bytes.subarray(start));
  const boundaryMatch = tail.match(/^[^\s]+[\s]+/);
  const afterBoundary = boundaryMatch ? tail.slice(boundaryMatch[0].length) : '';
  const cleanTail = afterBoundary.trim().length > 0 ? afterBoundary : tail;
  return {
    text: `${prefix}${cleanTail}`,
    truncated: true,
  };
}

/** Sanitize and wrap untrusted database-originated metadata text in explicit delimiters. */
export function wrapUntrustedDbData(raw: string): UntrustedDbText {
  const sanitized = sanitizeReviewableArtifact(raw)
    .replaceAll(UNTRUSTED_DB_DATA_START, '[escaped-untrusted-db-data-start]')
    .replaceAll(UNTRUSTED_DB_DATA_END, '[escaped-untrusted-db-data-end]');
  return Object.freeze({
    untrustedData: true,
    dataOrigin: 'database_metadata',
    content: `${UNTRUSTED_DB_DATA_START}\n${sanitized}\n${UNTRUSTED_DB_DATA_END}`,
  });
}
