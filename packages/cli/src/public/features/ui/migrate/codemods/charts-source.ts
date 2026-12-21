import { dirname, join } from '@std/path/posix';
import {
  bindingOffsets,
  type ImportDeclaration,
  type ModuleEdits,
  readModuleReferences,
} from './module-edits.ts';
import { type JsxAttribute, type JsxElement, lineAt } from './source-scan.ts';

const charts = {
  Chart: 'chart',
  ChartBlock: 'chart-block',
  Donut: 'donut',
} as const;

const paths = {
  OverTime: '@netscript/charts/over-time',
  Ranking: '@netscript/charts/ranking',
  Share: '@netscript/charts/share',
} as const;

type Component = keyof typeof paths;
type Legacy = keyof typeof charts;

function literal(attribute: JsxAttribute): string | undefined {
  if (attribute.kind === 'string') return attribute.value;
  return /^\s*(['"])([^'"]*)\1\s*$/.exec(attribute.value)?.[2];
}

/** Leave a call intact when its props do not have a direct counterpart. */
function replacement(
  name: Legacy,
  element: JsxElement,
  edits: ModuleEdits,
  typescript: boolean,
): { component: Component; props: string } | string {
  const { source } = edits.scan;
  const { start, end, attributes } = element;
  if (!source.slice(start, end).endsWith('/>') || source[start + 1 + element.name.length] === '<') {
    return 'Check the children or type arguments before changing this chart.';
  }
  const props = new Map(attributes.map((attr) => [attr.name, attr]));
  const data = props.get('data');
  if (!data || data.kind !== 'expression' || attributes.length !== props.size || props.has('')) {
    return 'Check the chart data and any spread props.';
  }
  // Keep expression evaluation order and comments between attributes.
  const changed = new Map<string, string>();
  // Attribute ranges include the braces. Match syntax with comments blanked out.
  const expression = (attr: JsxAttribute) =>
    edits.scan.code.slice(attr.end - 1 - attr.value.length, attr.end - 1).trim();
  const empty = /^\[\s*\](?:\s*as\s+const)?$/.test(expression(data));
  if (empty && typescript) {
    changed.set('data', `data={${data.value} as readonly { label: string; value: number }[]}`);
  }
  const extra: string[] = [];
  const title = props.get('title');
  if (!title) extra.push("title='Chart'");
  else if (name !== 'Chart' && title.kind === 'expression' && literal(title) === undefined) {
    changed.set('title', `title={(${title.value}) || 'Chart'}`);
  }
  let component: Component;
  if (name === 'Chart') {
    const series = props.get('series');
    const label = series?.kind === 'expression' &&
      /^\s*\[\s*\{\s*label\s*:\s*(['"])([^'"\\\n]*)\1\s*,?\s*\}\s*,?\s*\]\s*$/.exec(series.value);
    if (!label) {
      return 'Give each series its own numeric column and choose the measures for OverTime.';
    }
    const type = props.get('type');
    const form = type ? literal(type) : 'area';
    if (form !== 'line' && form !== 'area') return 'Choose an OverTime form for this chart type.';
    component = 'OverTime';
    changed.set('series', '');
    changed.set('type', '');
    if (!empty) {
      changed.set(
        'data',
        `data={(${data.value}).map(({ label, values }) => ({ label, value: values[0] }))}`,
      );
    }
    extra.push(`x='label' y='value' label={${JSON.stringify(label[2])}} form='${form}'`);
  } else if (name === 'Donut') {
    component = 'Share';
    extra.push("name='label' value='value' form='ring'");
    const total = props.get('total');
    if (total?.kind === 'expression') {
      const omitted = /^(undefined|null|void\s+0)$/.test(expression(total));
      changed.set('total', omitted ? '' : `total={(${total.value})?.toString()}`);
    } else if (total?.kind === 'string') {
      changed.set('total', source.slice(total.start, total.end));
    } else if (total) return 'Choose a total for Share.';
  } else {
    const variant = props.get('variant');
    const form = variant ? literal(variant) : 'bar';
    if (form !== 'bar' && form !== 'column') {
      return 'Choose Ranking for bars or OverTime for columns.';
    }
    changed.set('variant', '');
    const sub = props.get('sub');
    if (sub && props.has('description')) return 'Choose one description for the chart.';
    if (sub) changed.set('sub', 'description' + source.slice(sub.start + 3, sub.end));
    component = form === 'column' ? 'OverTime' : 'Ranking';
    extra.push(
      form === 'column'
        ? "x='label' y='value' label='Value' form='bars'"
        : "name='label' value='value' form='bars'",
    );
  }
  let kept = '';
  let offset = start + 1 + element.name.length;
  for (const attr of attributes) {
    if (
      (!changed.has(attr.name) &&
        !['title', 'data', 'key', 'id', 'description', 'locale'].includes(attr.name)) ||
      attr.kind === 'flag'
    ) {
      return `Check how to express "${attr.name}" on ${component}.`;
    }
    kept += source.slice(offset, attr.start) +
      (changed.get(attr.name) ?? source.slice(attr.start, attr.end));
    offset = attr.end;
  }
  kept += source.slice(offset, end - 2);
  return { component, props: [kept.trimStart().replace(/[ \t]+$/, ''), ...extra].join(' ') };
}

function uiModule(path: string, ui: string, specifier: string): string | undefined {
  const resolved = specifier.startsWith('.')
    ? join(dirname(path), specifier)
    : specifier.startsWith('@ui/')
    ? join(ui, specifier.slice(4))
    : specifier.startsWith('@app/')
    ? specifier.slice(5)
    : undefined;
  if (!resolved?.startsWith(ui + '/')) return;
  return resolved.slice(ui.length + 1).replace(/\.[jt]sx?$/, '');
}

/** Only migrate calls bound to a known copied component or its app barrel. */
export function rewriteCharts(path: string, edits: ModuleEdits, ui: string, notes: string[]): void {
  const { source, code, elements } = edits.scan;
  const note = (offset: number, message: string) =>
    notes.push(`${path}:${lineAt(source, offset)}: ${message}`);
  const locals = new Map<Component, string>();
  function use(origin: ImportDeclaration, component: Component): string {
    const local = locals.get(component);
    if (local) return local;
    const module = paths[component];
    const existing = edits.imports.filter((item) => item.module === module && !item.type)
      .flatMap((item) => item.names).find((binding) => !binding.type && binding.name === component);
    let chosen = existing?.local ?? component;
    if (!existing) {
      while (bindingOffsets(code, chosen).length || [...locals.values()].includes(chosen)) {
        chosen = 'Chart' + chosen;
      }
      edits.addImport(origin, module, { name: component, local: chosen, type: false });
    }
    locals.set(component, chosen);
    return chosen;
  }
  for (const origin of edits.imports) {
    const item = uiModule(path, ui, origin.module);
    if (!item || origin.type) continue;
    for (const binding of origin.names) {
      if (binding.type || !Object.hasOwn(charts, binding.name)) continue;
      const name = binding.name as Legacy;
      if (item !== 'mod' && item !== charts[name]) continue;
      const calls = elements.filter((el) => el.name === binding.local);
      const tags = new Set<number>();
      for (const el of calls) {
        tags.add(el.start + 1);
        // The scanner leaves the name in a paired closing tag visible in code.
        if (!source.startsWith('/>', el.end - 2)) {
          tags.add(source.lastIndexOf(binding.local, el.end - 1));
        }
      }
      const other = bindingOffsets(code, binding.local).filter((index) =>
        (index < origin.start || index >= origin.end) && !tags.has(index)
      );
      if (other.length || !calls.length) {
        for (const offset of other) {
          note(offset, `Review the ${binding.local} binding before changing the import.`);
        }
        continue;
      }
      let keep = false;
      for (const el of calls) {
        const target = replacement(name, el, edits, path.endsWith('.tsx'));
        if (typeof target === 'string') {
          note(el.start, target);
          keep = true;
          continue;
        }
        const local = use(origin, target.component);
        edits.replace(el.start, el.end, `<${local} ${target.props} />`);
      }
      if (!keep) edits.removeImport(origin, binding);
    }
  }
  for (const ref of readModuleReferences(edits.scan)) {
    const item = uiModule(path, ui, ref.module);
    if (!item || !Object.values<string>(charts).includes(item)) continue;
    if (!edits.imports.some((i) => i.start <= ref.start && ref.start < i.end && i.named)) {
      note(ref.start, `Check the ${item} import and choose the columns for the chart.`);
    }
  }
}
