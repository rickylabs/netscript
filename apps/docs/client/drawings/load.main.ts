const figures = document.querySelectorAll<HTMLElement>('[data-drawing]');
let styles: Promise<void> | undefined;
function loadStyles(): Promise<void> {
  return new Promise((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('sim.css', import.meta.url).href;
    link.onload = () => resolve();
    document.head.append(link);
  });
}
let observer: IntersectionObserver;
function watch() {
  observer?.disconnect();
  observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const host = entry.target as HTMLElement;
      observer.unobserve(host);
      host.removeAttribute('data-drawing');
      (styles ??= loadStyles()).then(() => {
        host.removeAttribute('style');
        if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
          const id = host.querySelector('.sim')!.id;
          void import(new URL(id + '.js', import.meta.url).href);
        }
      });
    }
  }, { rootMargin: innerHeight + 'px 0px' });
  for (const figure of figures) if (figure.hasAttribute('data-drawing')) observer.observe(figure);
}
watch();
addEventListener('resize', watch);
