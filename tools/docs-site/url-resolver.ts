export interface MountOptions {
  currentLogicalPage?: string;
  /** Only channel switch controls may supply exact, off-mount destinations. */
  allowedExternalChannels?: readonly string[];
}

function mount(baseUrl: string | URL): URL {
  const base = new URL(baseUrl);
  if (!/^https?:$/.test(base.protocol)) throw new TypeError('Expected an HTTP documentation URL');
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  base.search = base.hash = '';
  return base;
}

function directory(path: string): string {
  return /\/$|\/[^/]+\.[^/]+$/.test(path) ? path : path + '/';
}

function current(base: URL, page = '/'): URL {
  const url = new URL(page, base.origin);
  if (url.origin !== base.origin) throw new TypeError('Expected a logical page path');
  url.pathname = directory(url.pathname);
  if (!url.pathname.startsWith(base.pathname)) {
    url.pathname = base.pathname + url.pathname.slice(1);
  }
  return url;
}

/** Check the URL as a browser sees it, before stripping or applying any prefix. */
export function assertInMount(
  url: string | URL,
  baseUrl: string | URL,
  options: MountOptions = {},
): void {
  const base = mount(baseUrl);
  const actual = new URL(url, current(base, options.currentLogicalPage));
  if (actual.origin !== base.origin || actual.pathname.startsWith(base.pathname)) return;
  if (options.allowedExternalChannels?.some((entry) => new URL(entry, base).href === actual.href)) {
    return;
  }
  throw new Error(`URL escapes ${base.pathname}: ${actual.href}`);
}

/** Resolve a logical destination to a browser path. External URLs retain their original spelling. */
export function resolveDocsUrl(
  baseUrl: string | URL,
  destination: string,
  options: MountOptions = {},
): string {
  const base = mount(baseUrl);
  const path = destination.trim();
  const url = new URL(path, current(base, options.currentLogicalPage));
  if (url.origin !== base.origin) return destination;
  if (path.startsWith('/') && !path.startsWith('//')) {
    // A host path already in the project's namespace is never a new logical path.
    const project = '/' + base.pathname.split('/')[1] + '/';
    if (url.pathname === base.pathname.slice(0, -1)) url.pathname = base.pathname;
    else if (
      !url.pathname.startsWith(base.pathname) && !url.pathname.startsWith(project) &&
      !path.startsWith(project) &&
      !options.allowedExternalChannels?.some((entry) => new URL(entry, base).href === url.href)
    ) {
      url.pathname = base.pathname + url.pathname.slice(1);
    }
  }
  assertInMount(url, base, options);
  if (url.pathname.startsWith(base.pathname)) url.pathname = directory(url.pathname);
  return url.pathname + url.search + url.hash;
}
