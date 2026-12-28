const loaded = new Map<string, Promise<void>>();

/**
 * Load a stylesheet of the preview when a choice or a screen needs it, and only once.
 *
 * A server sometimes refuses a file for a moment, so this asks a second time. When that fails too,
 * the next call starts again. A rule wins over an equal one in an earlier sheet, so `place` decides
 * which sheets this one can change.
 */
export function loadStylesheet(name: string, place: Element = document.head): Promise<void> {
  let loading = loaded.get(name);
  if (!loading) {
    loading = request(name, place).catch(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await request(name, place);
    });
    loading.catch(() => loaded.delete(name));
    loaded.set(name, loading);
  }
  return loading;
}

function request(name: string, place: Element): Promise<void> {
  return new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('../' + name, import.meta.url).href;
    link.onload = () => resolve();
    link.onerror = () => {
      link.remove();
      reject(new Error('Cannot load the stylesheet ' + name));
    };
    place.append(link);
  });
}
