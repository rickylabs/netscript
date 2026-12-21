import type { TokenPreset } from '../tokens/domain/token-contract.ts';
import { collectReferencedCustomProps, splitTopLevelCommas } from '../tokens/theme/color-math.ts';
import {
  matchesParsedGeneratedSelector,
  parseGeneratedSelector,
  parseTopLevelCssBlocks,
} from '../tokens/theme/css-syntax.ts';
import { componentSelector } from './component-selectors.ts';
import type { RegistryCssOptions } from './css-options.ts';

// Only evaluate the finite theme guards authored in the registry. Never infer a component's
// interactive state from its initial markup, or change the specificity of a surviving guard.
function themeSelector(selector: string, preset: TokenPreset): string {
  const parsed = parseGeneratedSelector(selector);
  if (parsed) {
    const attributes = { theme: preset.language, flavor: preset.flavor };
    return matchesParsedGeneratedSelector(parsed, attributes) ||
        matchesParsedGeneratedSelector(parsed, { ...attributes, scheme: 'dark' })
      ? selector
      : '';
  }
  const guard = /:root:where\(((?:[^()]|:not\([^()]*\))+)\)/.exec(selector);
  if (guard && guard[1].startsWith('[data-theme=')) {
    const choices = splitTopLevelCommas(guard[1]).filter((choice) => {
      const theme = /data-theme=['"]?([\w-]+)/.exec(choice)?.[1];
      if (theme !== preset.language && theme !== preset.id) return false;
      if (choice.includes(':not([data-flavor])')) return preset.flavor === 'utility';
      const flavors = [...choice.matchAll(/data-flavor=['"]?([\w-]+)/g)].map((m) => m[1]);
      return !flavors.length || flavors.includes(preset.flavor ?? '') !== choice.includes(':not(');
    });
    return choices.length
      ? selector.replace(guard[0], ':root:where(' + choices.join(',') + ')')
      : '';
  }
  const nested = /^\[data-theme='([^']+)'\] &/.exec(selector);
  if (nested && nested[1] !== preset.language) return '';
  if (selector.includes(':root[data-theme]:not(') && preset.id === 'ns-one') return '';
  if (selector.includes(':is(:not([data-theme])') && preset.id !== 'ns-one') return '';
  return selector;
}

/** Build a dependency graph across all surviving declarations, including fallback and state values. */
export function selectCss(
  preset: TokenPreset,
  options: RegistryCssOptions,
  used: ReadonlySet<string>,
  sources: readonly { name: string; css: string }[],
): string {
  const live = new Set(options.readers);
  const graph = new Map<string, Set<string>>();
  type Emit = () => string;
  function compile(css: string, name: string): Emit {
    const emitters: Emit[] = [];
    for (const { kind, header, body, raw } of parseTopLevelCssBlocks(css)) {
      if (kind === 'comment') continue;
      if (body) {
        const selected = header.startsWith('@')
          ? componentSelector(header, name, options, used)
          : splitTopLevelCommas(header)
            .map((selector) => themeSelector(selector, preset))
            .map((selector) => componentSelector(selector, name, options, used))
            .filter(Boolean).join(',');
        if (!selected) continue;
        const render = compile(body, name);
        emitters.push(() => {
          const value = render();
          return value ? selected + '{' + value + '}' : '';
        });
        continue;
      }
      const property = /^(--ns-[\w-]+)\s*:/.exec(raw)?.[1];
      const references = collectReferencedCustomProps(raw);
      if (property) {
        const edges = graph.get(property) ?? new Set<string>();
        for (const ref of references) edges.add(ref);
        graph.set(property, edges);
      } else {
        for (const ref of references) live.add(ref);
      }
      emitters.push(() => !property || live.has(property) ? raw : '');
    }
    return () => emitters.map((emit) => emit()).join('');
  }
  const compiled = sources.map(({ css, name }) => compile(css, name));
  // Set iteration visits newly added values once, even when fallbacks introduce cycles.
  for (const name of live) for (const ref of graph.get(name) ?? []) live.add(ref);
  return compiled.map((emit) => emit()).join('\n');
}
