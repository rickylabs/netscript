/** Only the theme chosen in the picker gets an image URL. The browser picks one width. */
type Pictures = Record<string, Record<string, string>>;
let manifest: Promise<Pictures> | undefined;

async function pictures(): Promise<Pictures> {
  const response = await fetch(new URL('manifest.json', import.meta.url));
  if (!response.ok) throw new Error('Could not load the theme pictures.');
  return response.json();
}

function loadManifest(): Promise<Pictures> {
  return (manifest ??= pictures().catch((error) => {
    manifest = undefined;
    throw error;
  }));
}

/** Set data-theme-picture on an image when the reader chooses a theme. */
async function update(image: HTMLImageElement): Promise<void> {
  const theme = image.dataset.themePicture;
  if (!theme) {
    image.removeAttribute('src');
    image.removeAttribute('srcset');
    image.removeAttribute('sizes');
    return;
  }
  const all = await loadManifest();
  if (!Object.hasOwn(all, theme)) return;
  const rawScheme = image.dataset.scheme || document.documentElement.dataset.scheme || 'light';
  const scheme = rawScheme === 'dark' ? 'dark' : 'light';
  const address = (width: number) =>
    new URL(all[theme][scheme + '-' + width], import.meta.url).href;
  image.loading = 'lazy';
  image.sizes = '(max-width: 599px) 390px, 1440px';
  image.srcset = address(390) + ' 390w, ' + address(1440) + ' 1440w';
  image.src = address(1440);
}

function refresh() {
  for (const image of document.querySelectorAll<HTMLImageElement>('img[data-theme-picture]')) {
    void update(image).catch(() => {});
  }
}
new MutationObserver(refresh).observe(document.documentElement, {
  subtree: true,
  attributes: true,
  attributeFilter: ['data-theme-picture', 'data-scheme'],
});
refresh();
