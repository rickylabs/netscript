const figures = [...document.querySelectorAll<HTMLElement>('[data-drawing]')];
let styles: Promise<void> | undefined;
function loadStyles(): Promise<void> {
  return new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('sim.css', import.meta.url).href;
    link.onload = () => resolve();
    link.onerror = () => {
      link.remove();
      styles = undefined;
      reject(new Error('Could not load drawing styles.'));
    };
    document.head.append(link);
  });
}
let observer: IntersectionObserver | undefined;
let lastHeight = innerHeight;
function remaining(): HTMLElement[] {
  return figures.filter((figure) => figure.hasAttribute('data-drawing'));
}
function watch() {
  observer?.disconnect();
  const pending = remaining();
  if (!pending.length) {
    removeEventListener('resize', onResize);
    return;
  }
  observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const host = entry.target as HTMLElement;
      observer?.unobserve(host);
      host.removeAttribute('data-drawing');
      (styles ??= loadStyles()).then(() => {
        host.removeAttribute('style');
        if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
          const id = host.querySelector('.sim')?.id;
          if (id) void import(new URL(id + '.js', import.meta.url).href).catch(() => {});
        }
      }).catch(() => {
        host.removeAttribute('style');
      });
    }
    if (!remaining().length) {
      observer?.disconnect();
      removeEventListener('resize', onResize);
    }
  }, { rootMargin: innerHeight + 'px 0px' });
  for (const figure of pending) observer.observe(figure);
}
function onResize() {
  if (innerHeight === lastHeight) return;
  lastHeight = innerHeight;
  watch();
}
watch();
addEventListener('resize', onResize);
