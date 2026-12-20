/**
 * Pure selector-stripping and HTML-drift policy for the benchmark stylesheet.
 *
 * Kept free of Vite/Node-API imports so `apps/docs` unit tests can exercise it without `--allow-ffi`.
 */

const ALLOWED_FORMS = new Set(['bar', 'bars', 'bump', 'range']);
const ALLOWED_STATUSES = new Set(['ready']);

const STRIPPED_CLASSES =
  /\.(?:code-|ns-(?:alert|card|surface|file-tree|inline-notice|panel)|docs-(?:tree|related|recoveries|callout|step|code|folders|caption|diagram|drawing))/;
const STRIPPED_CLASS_NAME =
  /^(?:code-|ns-(?:alert|card|surface|file-tree|inline-notice|panel)|docs-(?:tree|related|recoveries|callout|step|code|folders|caption|diagram|drawing))/;
const STRIPPED_CHART_ATTR = /\bdata-chart-(marks|axis|grid|readout)=/;
const DATA_SHAPE = /\[data-shape(?:=['"]?[a-z0-9-]+['"]?)?\]/;
const DATA_FORM = /\[data-form=['"]?([a-z0-9-]+)['"]?\]/g;
const DATA_STATUS = /\[data-status=['"]?([a-z0-9-]+)['"]?\]/g;
const STRIPPED_CHART_TYPE = /\[data-chart=['"]?trend['"]?\]/;

/** Split a selector list on top-level commas, respecting nested parentheses and attribute brackets. */
function splitSelectorList(input: string): string[] {
  const parts: string[] = [];
  let paren = 0;
  let bracket = 0;
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '(') paren++;
    else if (ch === ')') paren = Math.max(0, paren - 1);
    else if (ch === '[') bracket++;
    else if (ch === ']') bracket = Math.max(0, bracket - 1);
    else if (ch === ',' && paren === 0 && bracket === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(input.slice(start).trim());
  return parts.filter(Boolean);
}

/**
 * Evaluate a selector recursively:
 * - `:not(...)` arguments are skipped (negating a stripped token still matches live elements).
 * - `:is(...)` and `:where(...)` are stripped only when *every* branch in the list is stripped.
 * - Any stripped token outside functional pseudos strips the whole selector.
 */
function isDeadSelector(selector: string): boolean {
  let outer = '';
  for (let i = 0; i < selector.length;) {
    const rest = selector.slice(i);
    const match = rest.match(/^:(is|where|not)\(/);
    if (!match) {
      outer += selector[i++];
      continue;
    }
    const kind = match[1];
    const bodyStart = i + match[0].length;
    let cursor = bodyStart;
    let depth = 1;
    while (cursor < selector.length && depth > 0) {
      const ch = selector[cursor++];
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
    }
    const inner = selector.slice(bodyStart, depth === 0 ? cursor - 1 : cursor);
    if (kind === 'is' || kind === 'where') {
      const branches = splitSelectorList(inner);
      if (branches.length > 0 && branches.every((branch) => isDeadSelector(branch))) {
        return true;
      }
    }
    i = cursor;
  }

  if (STRIPPED_CLASSES.test(outer)) return true;
  if (DATA_SHAPE.test(outer)) return true;
  if (STRIPPED_CHART_TYPE.test(outer)) return true;
  for (const [, form] of outer.matchAll(DATA_FORM)) {
    if (!ALLOWED_FORMS.has(form)) return true;
  }
  for (const [, status] of outer.matchAll(DATA_STATUS)) {
    if (!ALLOWED_STATUSES.has(status)) return true;
  }
  return false;
}

/** Return true when a CSS at-rule is unused on `/benchmarks/` and should be removed. */
export function shouldStripBenchmarkAtRule(name: string, params: string): boolean {
  if (name === 'scope' && /data-chart-(?:marks|axis|grid|readout)/.test(params)) return true;
  if (name === 'keyframes' && /^(?:code-|ns-plot-wait$)/.test(params)) return true;
  return false;
}

/** Return true when a CSS selector only targets components, shapes, or forms absent from `/benchmarks/`. */
export function shouldStripBenchmarkSelector(selector: string): boolean {
  return isDeadSelector(selector);
}

/** Assert that rendered `/benchmarks/` HTML does not rely on any class or attribute stripped from `benchmarks.css`. */
export function assertBenchmarkHtml(html: string): void {
  for (const [, attr, value] of html.matchAll(/\bdata-(form|status)="([^"]+)"/g)) {
    if (attr === 'form' && !ALLOWED_FORMS.has(value)) {
      throw new Error(`benchmarks.css strips data-form="${value}"; update benchmark-styles.ts.`);
    }
    if (attr === 'status' && !ALLOWED_STATUSES.has(value)) {
      throw new Error(`benchmarks.css strips data-status="${value}"; update benchmark-styles.ts.`);
    }
  }
  if (/\bdata-shape=/.test(html)) {
    throw new Error('benchmarks.css strips [data-shape]; update benchmark-styles.ts.');
  }
  const chartAttr = html.match(STRIPPED_CHART_ATTR);
  if (chartAttr) {
    throw new Error(
      `benchmarks.css strips data-chart-${chartAttr[1]}; update benchmark-styles.ts.`,
    );
  }
  for (const [, classes] of html.matchAll(/\bclass="([^"]+)"/g)) {
    for (const name of classes.split(/\s+/)) {
      if (STRIPPED_CLASS_NAME.test(name)) {
        throw new Error(`benchmarks.css strips .${name}; update benchmark-styles.ts.`);
      }
    }
  }
}
