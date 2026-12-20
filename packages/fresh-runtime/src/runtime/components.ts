// Shared Fresh components adapted from dist/runtime/{head,partial,navigation}.js.
// See THIRD_PARTY_NOTICES.md. Keep this module independent of server hooks and Node.
import { type Context, createContext, Fragment, h, type VNode } from 'preact';
import { useContext } from 'preact/hooks';
import type { PageContent, PartialProps } from '../domain/types.ts';

/** @deprecated Use a platform check at the call site. Removal planned in 0.2. */
export const IS_BROWSER: boolean = typeof document !== 'undefined';

export const HeadCollector: Context<((children: PageContent) => void) | null> = createContext<
  ((children: PageContent) => void) | null
>(null);

/** Contribute elements to the document head. The last title or keyed entry wins. */
export function Head(props: { children?: PageContent }): null {
  useContext(HeadCollector)?.(props.children);
  return null;
}

// preact-render-to-string's comment extension is absent from Fragment's public props.
export function comment(text: string): VNode {
  return h<{ UNSTABLE_comment?: string }>(Fragment, { UNSTABLE_comment: text });
}

/** Mark a named region for replacement, append or prepend during partial navigation. */
export function Partial({ name, children, mode = 'replace' }: PartialProps): PageContent {
  if (typeof name !== 'string' || !name || /--|[<>]/.test(name)) {
    throw new TypeError('Invalid partial name');
  }
  if (!['replace', 'append', 'prepend'].includes(mode)) throw new TypeError('Invalid partial mode');
  if (IS_BROWSER) return children;
  return h(
    Fragment,
    null,
    comment(`fresh-partial:${mode}:${name}`),
    children,
    comment('/fresh-partial'),
  );
}

// A full document or an SSR tree never has an in-flight client navigation.
const idle = Object.freeze({ value: false });
export const NavigationContext: Context<{ readonly value: boolean }> = createContext<
  { readonly value: boolean }
>(idle);

/** Read partial navigation activity. Use navigating.use() inside a component. */
export const navigating: {
  (): { readonly value: boolean };
  /** Subscribe to the active navigation provider. */
  use(): { readonly value: boolean };
} = Object.assign(() => idle, { use: () => useContext(NavigationContext) });
