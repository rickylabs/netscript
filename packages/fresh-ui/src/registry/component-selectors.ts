import { splitTopLevelCommas } from '../tokens/theme/color-math.ts';
import type { RegistryCssOptions } from './css-options.ts';

// Registry dependencies select whole files. These files have multiple independent consumers.
// An explicit request for a support sheet keeps all its consumers.
const SHARED: Readonly<Record<string, readonly string[]>> = {
  'surface-styles': ['card', 'panel'],
  'alert-styles': ['alert', 'inline-notice'],
  'form-control-styles': ['input', 'select', 'textarea'],
  'choice-styles': ['switch', 'checkbox'],
  'floating-styles': [
    'popover',
    'tooltip',
    'dialog',
    'menubar',
    'hover-card',
    'context-menu',
    'link-preview',
    'menu-items',
  ],
  card: ['card', 'responsive-table', 'data-table'],
  alert: ['alert'],
  panel: ['panel'],
  buttons: ['dashboard', 'button-group'],
  checks: ['checkbox', 'radio-group'],
  fields: ['input', 'select', 'textarea', 'input-group', 'search', 'field', 'label'],
  focus: ['switch', 'checkbox'],
  dialogs: ['dialog', 'alert-dialog', 'desktop-dialog'],
  messages: ['alert', 'inline-notice', 'toast', 'notification-item'],
  menus: ['menu-items'],
  tabs: ['tabs', 'toggle-group'],
};

const ALIASES: Readonly<Record<string, string>> = {
  dashboard: 'sidebar-shell',
  field: 'form-field',
  'input-frame': 'input',
  'notification-item': 'notification-styles',
};

function layoutSelector(text: string, used: ReadonlySet<string>): string {
  if (text.includes("data-scope='tabs'")) return used.has('tabs') ? text : '';
  if (text.includes('breadcrumb')) return used.has('breadcrumb') ? text : '';
  if (/ns-dashboard|data-scope='(?:app-shell|sidebar|top-bar)/.test(text)) {
    return used.has('sidebar-shell') ? text : '';
  }
  if (text.startsWith('@keyframes ns-fade-in')) return '';
  // Other layout utilities are opt-in, apart from the classes used by composite registry items.
  if (!text.includes('.ns-')) return text;
  if (/\.ns-(?:page-header|status-)/.test(text) && used.has('page-header')) return text;
  if (text.includes('.ns-grid') && used.has('skeleton')) return text;
  if (
    text.includes('.ns-cluster') &&
    ['page-header', 'pagination', 'skeleton'].some((v) => used.has(v))
  ) return text;
  if (
    text.includes('.ns-stack') &&
    ['page-header', 'detail-layout', 'empty-state', 'skeleton'].some((v) => used.has(v))
  ) return text;
  return '';
}

/** Filter the registry's positive selector lists. Leave state predicates and negations alone. */
function alternatives(text: string, keep: (selector: string) => boolean): string {
  const groups = /:(is|where|has)\(/g;
  let output = '';
  let from = 0;
  while (groups.test(text)) {
    const start = groups.lastIndex;
    let end = start;
    let depth = 1;
    for (; end < text.length && depth; end++) {
      if (text[end] === '(') depth++;
      if (text[end] === ')') depth--;
    }
    if (depth) return text;
    const choices = splitTopLevelCommas(text.slice(start, end - 1))
      .map((choice) => alternatives(choice, keep)).filter(Boolean);
    if (!choices.length) return '';
    output += text.slice(from, start) + choices.join(',') + ')';
    from = groups.lastIndex = end;
  }
  output += text.slice(from);
  return keep(output) ? output : '';
}

/** Keep components and explicitly selected parts without consulting an initial DOM snapshot. */
export function componentSelector(
  text: string,
  name: string,
  options: RegistryCssOptions,
  used: ReadonlySet<string>,
): string {
  if (name === 'tokens' && text.includes('.ns-dashboard') && !used.has('sidebar-shell')) return '';
  if (name.endsWith('-styles') && options.components.includes(name)) return text;
  if (name === 'layout-objects' && !options.components.includes(name)) {
    return layoutSelector(text, used);
  }
  if (name === 'sheet-styles') {
    if (text.startsWith('body:has(')) {
      return alternatives(
        text,
        (selector) =>
          (!selector.includes("[data-scope='sheet']") || used.has('sheet')) &&
          (!selector.includes("[data-scope='dialog']") || used.has('dialog')),
      );
    }
    return used.has('sheet') ? text : '';
  }
  const owners = SHARED[name];
  if (!owners || text.startsWith('@')) return text;
  const parts: Readonly<Record<string, readonly string[] | undefined>> = options.parts ?? {};
  const keep = (selector: string): boolean => {
    for (
      const [, scope, cls, part] of selector.matchAll(
        /\[data-scope='([\w-]+)'\]|\.ns-([a-z0-9-]+)(?:__([\w-]+))?/g,
      )
    ) {
      const id = scope ?? cls;
      if (!owners.includes(id)) continue;
      const owner = ALIASES[id] ?? id;
      if (!used.has(owner)) return false;
      const selected = parts[owner];
      if (selected && part && !selected.includes(part === 'sr-label' ? 'title' : part)) {
        return false;
      }
    }
    return true;
  };
  let result = alternatives(text, keep);
  for (const owner of owners) {
    const selected = parts[owner];
    if (!selected || !result.includes("[data-scope='" + owner + "']")) continue;
    // A shared scope followed by a part belongs to both components if both are in use.
    if (
      owners.some((other) => other !== owner && result.includes("[data-scope='" + other + "']"))
    ) continue;
    result = alternatives(result, (selector) => {
      const part = /\[data-part='([\w-]+)'\]/.exec(selector)?.[1];
      return !part || part === 'root' || selected.includes(part);
    });
  }
  return result;
}
