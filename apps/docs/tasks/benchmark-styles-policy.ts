/**
 * Pure selector-stripping and HTML-drift policy for page stylesheets.
 *
 * Kept free of Vite/Node-API imports so `apps/docs` unit tests can exercise it without `--allow-ffi`.
 */

const CHARTS = new Set([
  'axes',
  'scatter',
  'radar',
  'swarm',
  'flow',
  'share',
  'rows',
  'ranking',
  'compare',
  'goal',
]);
const ALLOWED_FORMS = new Set([
  'units',
  'line',
  'pair',
  'steps',
  'stack',
  'share',
  'range',
  'dial',
  'ring',
  'waffle',
  'bump',
]);
const ALLOWED_STATUSES = new Set(['ready']);
const STRIPPED_CHART_ATTRS = new Set([
  'data-chart-marks',
  'data-chart-axis',
  'data-chart-grid',
  'data-chart-readout',
]);

const STRIPPED_CLASS_NAME =
  /^(?:code-[a-z0-9_-]*|(?:ns-(?:alert|alert-dialog|card|surface|file-tree|inline-notice|panel)|docs-(?:tree|related|recoveries|callout|step|code|folders|caption|diagram|drawing))(?=$|__|--))/;

// The home page has code and drawings, but no article navigation, cards or callouts.
const ARTICLE_ONLY =
  /^(?:ns-(?:alert|card|panel|inline-notice)|docs-(?:article|related|callout|step|note|page-bar|page-sections|section-links|contents|breadcrumb|replaces|row|subsection|folders)|code-block__(?:tabs|file))(?=$|__|--)/;

// The builder has its own editor and examples. Its menu uses the docs sheet header.
const OMIT_FROM_BUILDER =
  /^(?:code-|ns-sheet__|(?:docs-(?:body|caption|code|figure|lede|meta|raised|sheet-link--sections|table)|ns-(?:component-index|component-preview|heading-anchor))(?=$|__|--))/;

type Sheet = 'home' | 'benchmark' | 'builder';

function omitClass(name: string, sheet: Sheet): boolean {
  if (sheet === 'benchmark') return STRIPPED_CLASS_NAME.test(name);
  return ARTICLE_ONLY.test(name) || (sheet === 'builder' && OMIT_FROM_BUILDER.test(name));
}

const SHAPES = new Set(['arc', 'dots', 'cells']);
const DATA_SHAPE_ATTR = /^data-shape$/i;
const DATA_FORM_ATTR = /^data-form$/i;
const DATA_STATUS_ATTR = /^data-status$/i;
const DATA_CHART_ATTR = /^data-chart$/i;

/** Advance past a quoted CSS string starting at `index` (`'` or `"`), honoring backslash escapes. */
function skipQuoted(input: string, index: number): number {
  const quote = input[index];
  let i = index + 1;
  while (i < input.length) {
    const ch = input[i++];
    if (ch === '\\') {
      if (i < input.length) i++;
    } else if (ch === quote) {
      break;
    }
  }
  return i;
}

/** Advance past a `[...]` CSS attribute selector starting at `index`, honoring quotes and escapes. */
function skipBrackets(input: string, index: number): number {
  let i = index + 1;
  while (i < input.length) {
    const ch = input[i];
    if (ch === '\\') {
      i += 2;
    } else if (ch === '"' || ch === "'") {
      i = skipQuoted(input, i);
    } else if (ch === ']') {
      return i + 1;
    } else {
      i++;
    }
  }
  return i;
}

/** Split a selector list on top-level commas, respecting quotes, escapes, parens, and brackets. */
function splitSelectorList(input: string): string[] {
  const parts: string[] = [];
  let paren = 0;
  let bracket = 0;
  let start = 0;
  for (let i = 0; i < input.length;) {
    const ch = input[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = skipQuoted(input, i);
      continue;
    }
    if (ch === '(') paren++;
    else if (ch === ')') paren = Math.max(0, paren - 1);
    else if (ch === '[') bracket++;
    else if (ch === ']') bracket = Math.max(0, bracket - 1);
    else if (ch === ',' && paren === 0 && bracket === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
    i++;
  }
  parts.push(input.slice(start).trim());
  return parts.filter(Boolean);
}

/** Parse one `[attr]` or `[attr=val]` CSS attribute selector (excluding surrounding brackets). */
function parseCssAttribute(raw: string): { name: string; value?: string } | null {
  const trimmed = raw.trim();
  const match = trimmed.match(/^([a-z0-9_-]+)(?:\s*=\s*(.+?))?(?:\s+[is])?$/i);
  if (!match) return null;
  const name = match[1];
  let value = match[2]?.trim();
  if (value !== undefined && value.length >= 2) {
    const first = value[0];
    if ((first === '"' || first === "'") && value[value.length - 1] === first) {
      value = value.slice(1, -1);
    }
  }
  return { name, value };
}

/** Read one complete CSS identifier starting at `start`, decoding backslash and hex escapes. */
function readCssIdent(input: string, start: number): { ident: string; end: number } {
  let i = start;
  let ident = '';
  while (i < input.length) {
    const ch = input[i];
    if (ch === '\\') {
      if (i + 1 >= input.length) break;
      const hex = input.slice(i + 1).match(/^([0-9a-f]{1,6})(?:\r\n|[ \t\r\n\f])?/i);
      if (hex) {
        const code = Number.parseInt(hex[1], 16);
        ident += code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
          ? String.fromCodePoint(code)
          : '\uFFFD';
        i += 1 + hex[0].length;
      } else {
        ident += input[i + 1];
        i += 2;
      }
      continue;
    }
    if (/[a-z0-9_-]/i.test(ch) || ch.charCodeAt(0) >= 0x80) {
      ident += ch;
      i++;
      continue;
    }
    break;
  }
  return { ident, end: i };
}

/** Check whether simple tokens (classes and attribute selectors) outside functional pseudos are dead. */
function hasDeadOuterToken(outer: string, sheet: Sheet): boolean {
  for (let i = 0; i < outer.length;) {
    const ch = outer[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = skipQuoted(outer, i);
      continue;
    }
    if (ch === '[') {
      const end = skipBrackets(outer, i);
      const parsed = parseCssAttribute(outer.slice(i + 1, outer[end - 1] === ']' ? end - 1 : end));
      if (parsed && sheet === 'benchmark') {
        if (DATA_SHAPE_ATTR.test(parsed.name) && parsed.value && !SHAPES.has(parsed.value)) {
          return true;
        }
        if (DATA_CHART_ATTR.test(parsed.name) && parsed.value && !CHARTS.has(parsed.value)) {
          return true;
        }
        if (
          DATA_FORM_ATTR.test(parsed.name) && parsed.value !== undefined &&
          !ALLOWED_FORMS.has(parsed.value)
        ) return true;
        if (
          DATA_STATUS_ATTR.test(parsed.name) && parsed.value !== undefined &&
          !ALLOWED_STATUSES.has(parsed.value)
        ) return true;
      }
      i = end;
      continue;
    }
    if (ch === '.') {
      const { ident, end } = readCssIdent(outer, i + 1);
      if (ident.length > 0) {
        if (omitClass(ident, sheet)) return true;
        i = end;
        continue;
      }
    }
    i++;
  }
  return false;
}

/**
 * Evaluate a selector recursively:
 * - `:not(...)` arguments are skipped (negating a stripped token still matches live elements).
 * - `:is(...)`, `:where(...)`, and `:has(...)` are stripped only when *every* branch in the list is stripped.
 * - Any stripped class or attribute token outside functional pseudos strips the whole selector.
 */
function isDeadSelector(selector: string, sheet: Sheet): boolean {
  let outer = '';
  for (let i = 0; i < selector.length;) {
    const ch = selector[i];
    if (ch === '\\') {
      outer += selector.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const end = skipQuoted(selector, i);
      outer += selector.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '[') {
      const end = skipBrackets(selector, i);
      outer += selector.slice(i, end);
      i = end;
      continue;
    }
    const rest = selector.slice(i);
    const match = rest.match(/^:(is|where|not|has)\(/i);
    if (!match) {
      outer += selector[i++];
      continue;
    }
    const kind = match[1].toLowerCase();
    const bodyStart = i + match[0].length;
    let cursor = bodyStart;
    let depth = 1;
    while (cursor < selector.length && depth > 0) {
      const next = selector[cursor];
      if (next === '\\') {
        cursor += 2;
      } else if (next === '"' || next === "'") {
        cursor = skipQuoted(selector, cursor);
      } else if (next === '[') {
        cursor = skipBrackets(selector, cursor);
      } else {
        if (next === '(') depth++;
        else if (next === ')') depth--;
        cursor++;
      }
    }
    if (depth !== 0) return false;
    const inner = selector.slice(bodyStart, cursor - 1);
    if (kind === 'is' || kind === 'where' || kind === 'has') {
      const branches = splitSelectorList(inner);
      if (branches.length > 0 && branches.every((branch) => isDeadSelector(branch, sheet))) {
        return true;
      }
    }
    i = cursor;
  }

  return hasDeadOuterToken(outer, sheet);
}

/** Return true when a CSS at-rule is unused on `/benchmarks/` and should be removed. */
export function shouldStripBenchmarkAtRule(name: string, params: string): boolean {
  if (name === 'scope' && /data-chart-(?:marks|axis|grid|readout)/i.test(params)) return true;
  if (name === 'keyframes' && /^(?:code-|ns-plot-wait$)/.test(params)) return true;
  return false;
}

/** Return true when a CSS selector only targets components, shapes, or forms absent from `/benchmarks/`. */
export function shouldStripBenchmarkSelector(selector: string): boolean {
  return isDeadSelector(selector, 'benchmark');
}

/** Extract HTML start-tag attribute pairs, supporting double/single/unquoted and bare boolean attributes. */
function* readHtmlTagAttributes(html: string): Generator<{ name: string; value?: string }> {
  const tagPattern = /<[a-z][a-z0-9-]*\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/gi;
  const attrPattern = /([a-z][a-z0-9:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gi;
  for (const tag of html.matchAll(tagPattern)) {
    const attrs = tag[1];
    if (!attrs) continue;
    for (const attr of attrs.matchAll(attrPattern)) {
      const name = attr[1].toLowerCase();
      const value = attr[2] ?? attr[3] ?? attr[4];
      yield { name, value };
    }
  }
}

/** Assert that rendered `/benchmarks/` HTML does not rely on any class or attribute stripped from `benchmarks.css`. */
export function assertBenchmarkHtml(html: string): void {
  for (const { name, value } of readHtmlTagAttributes(html)) {
    if (name === 'data-chart' && (!value || !CHARTS.has(value))) {
      throw new Error(`benchmarks.css strips data-chart="${value}". Update benchmark-styles.ts.`);
    }
    if (name === 'data-form' && value !== undefined && !ALLOWED_FORMS.has(value)) {
      throw new Error(`benchmarks.css strips data-form="${value}"; update benchmark-styles.ts.`);
    }
    if (name === 'data-status' && value !== undefined && !ALLOWED_STATUSES.has(value)) {
      throw new Error(`benchmarks.css strips data-status="${value}"; update benchmark-styles.ts.`);
    }
    if (name === 'data-shape' && (!value || !SHAPES.has(value))) {
      throw new Error('benchmarks.css strips [data-shape]; update benchmark-styles.ts.');
    }
    if (STRIPPED_CHART_ATTRS.has(name)) {
      throw new Error(`benchmarks.css strips ${name}; update benchmark-styles.ts.`);
    }
    if (name === 'class' && value) {
      for (const cls of value.split(/\s+/)) {
        if (STRIPPED_CLASS_NAME.test(cls)) {
          throw new Error(`benchmarks.css strips .${cls}; update benchmark-styles.ts.`);
        }
      }
    }
  }
}

/** Keep shared selectors with at least one branch that applies on the home page. */
export function shouldStripHomeSelector(selector: string): boolean {
  return isDeadSelector(selector, 'home');
}

export function shouldStripBuilderSelector(selector: string): boolean {
  return isDeadSelector(selector, 'builder');
}

/** Fail the build when a page starts using an omitted component. */
export function assertHomeHtml(html: string): void {
  assertPageClasses(html, 'home');
}

export function assertBuilderHtml(html: string): void {
  assertPageClasses(html, 'builder');
}

function assertPageClasses(html: string, sheet: 'home' | 'builder'): void {
  for (const { name, value } of readHtmlTagAttributes(html)) {
    if (name !== 'class' || !value) continue;
    for (const cls of value.split(/\s+/)) {
      if (omitClass(cls, sheet)) {
        throw new Error(`${sheet}.css strips .${cls}. Check the page styles.`);
      }
    }
  }
}
