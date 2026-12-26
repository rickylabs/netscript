/** Which links show a preview. A page loads ahead only when opening it changes nothing. */

/** The mark on a link, or on a part of the page for the links in its text. `false` ends it. */
const MARK = 'data-link-preview';
const TEXT = 'p, li, dd, dt, td, blockquote, figcaption';
/** A menu has actions in it, and so do the edges of a page. */
const NO_TEXT = 'nav, header, footer, menu, form, [role=menu], [role=toolbar]';
/** Everything outside of an open dialog is out of reach, and the preview would be there. */
const LAYER = 'dialog, [popover]';
/** An address that ends a session or takes something away. The word starts a part or a value. */
const ACTION =
  /(?:^|[/?&=])(?:(?:sign|log)[-_]?(?:out|off)|unsubscribe|delete|remove)(?![a-z0-9])/i;
/** A file is not a page. */
const FILE = /\.(?!html?$)[a-z][a-z0-9]*$/i;

/** The link with a preview at this place. */
export function previewedLink(target: EventTarget | null): HTMLAnchorElement | undefined {
  const link = target instanceof Element ? target.closest<HTMLAnchorElement>('a[href]') : null;
  return link && isMarked(link) && isSafe(link) ? link : undefined;
}

/** The text that a link stands in. Its preview opens below it. */
export function textAround(link: Element): Element {
  return link.closest(TEXT) ?? link.parentElement ?? link;
}

/** Whether the text at this place has a link with a preview. */
export function hasPreviewNear(target: EventTarget | null): boolean {
  const text = target instanceof Element && target.closest(TEXT);
  return text
    ? [...text.querySelectorAll('a[href]')].some((link) => previewedLink(link))
    : Boolean(previewedLink(target));
}

/** The link in each of its lines. A break at its start leaves an empty part in the line before. */
export function partsOf(link: Element): DOMRect[] {
  return [...link.getClientRects()].filter(({ width }) => width > 0);
}

/** The address without its hash. Two links to one page load it once. */
export function addressOf({ href }: { readonly href: string }): string {
  return href.split('#')[0];
}

function isMarked(link: HTMLAnchorElement): boolean {
  const owner = link.closest(`[${MARK}]`);
  if (!owner || owner.getAttribute(MARK) === 'false' || link.closest(LAYER)) return false;
  if (owner === link) return true;
  // The mark of a part is for the links in its sentences. A link that stands alone can be a button.
  const text = link.closest(TEXT);
  return text !== null && !link.closest(NO_TEXT) &&
    text.textContent?.trim() !== link.textContent?.trim();
}

function isSafe(link: HTMLAnchorElement): boolean {
  const { href, pathname, search, rel } = link;
  const target = link.target || document.querySelector<HTMLBaseElement>('base[target]')?.target;
  return href.startsWith(`${location.origin}/`) && addressOf(link) !== addressOf(location) &&
    (!target || target.toLowerCase() === '_self') && !link.hasAttribute('download') &&
    !/\bnofollow\b/i.test(rel) && !leavesRouter(link) &&
    !ACTION.test(pathname + search) && !FILE.test(pathname);
}

/** A link that asks for a full load among links that do not. A sign-in or a sign-out does that. */
function leavesRouter(link: HTMLAnchorElement): boolean {
  const owner = link.closest('[f-client-nav]');
  return owner?.getAttribute('f-client-nav') === 'false' &&
    Boolean(owner.parentElement?.closest('[f-client-nav]:not([f-client-nav=false])'));
}
