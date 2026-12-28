/** Starts the landing page. A chapter gets its script when the reader comes near it. */
import { connectChoices, connectCopyButtons } from './controls.ts';
import { connectDocsLinks } from './docs-links.ts';
import { twice } from './files.ts';
import { connectHeader } from './header.ts';
import { highlight } from './highlight.ts';
import { startSystem } from './hero/system.ts';
import { byId, whenSeen } from './motion.ts';
import { connectSchemeControls } from './scheme.ts';
import { connectTypeCards } from './type-cards.ts';

type Chapter = { start(section: HTMLElement): void | Promise<void> };

/** The chapters that need a script, by the id of their section. */
const CHAPTERS: Readonly<Record<string, () => Promise<Chapter>>> = {
  levels: () => import('./chapters/levels.ts'),
  contracts: () => import('./chapters/contracts.ts'),
  client: () => import('./chapters/client.ts'),
  interface: () => import('./chapters/interface.ts'),
  components: () => import('./chapters/components.ts'),
  jobs: () => import('./chapters/jobs.ts'),
  live: () => import('./chapters/live.ts'),
  'sign-in': () => import('./chapters/sign-in.ts'),
  agents: () => import('./chapters/agents.ts'),
  plugins: () => import('./chapters/plugins.ts'),
  trace: () => import('./chapters/trace.ts'),
  deploy: () => import('./chapters/deploy.ts'),
  benchmarks: () => import('./chapters/benchmarks.ts'),
  parts: () => import('./chapters/included.ts'),
  start: () => import('./chapters/start.ts'),
  desktop: () => import('./chapters/desktop.ts'),
};

export function startLanding({ dataset }: HTMLElement): void {
  connectSchemeControls();
  connectChoices();
  connectCopyButtons();
  connectHeader();
  connectDocsLinks();
  startSystem(byId('net'));
  connectTypeCards(`${dataset.base}landing-files/types.json`);
  for (const figure of document.querySelectorAll<HTMLElement>('[data-lines]')) highlight(figure);

  loadChapters();

  // The full stop arrives when the sentence can be read.
  const closing = byId('close');
  whenSeen(
    closing.querySelector('.close__say')!,
    () => closing.toggleAttribute('data-in', true),
    .85,
  );
}

/** Load what is near the screen first, and the rest when the browser has time. */
function loadChapters(): void {
  const waiting = new Map<HTMLElement, () => Promise<Chapter>>(
    Object.entries(CHAPTERS).map(([id, load]) => [byId(id), load]),
  );
  const load = async (section: HTMLElement) => {
    const chapter = waiting.get(section);
    if (!chapter) return;
    waiting.delete(section);
    observer.unobserve(section);
    try {
      await (await twice(chapter)).start(section);
      section.dataset.ready = '';
    } catch (error) {
      // The other chapters still start.
      console.error(error);
    }
  };
  const observer = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (isIntersecting) void load(target as HTMLElement);
    }
  }, { rootMargin: '100% 0px' });
  for (const section of waiting.keys()) observer.observe(section);

  const whenIdle = globalThis.requestIdleCallback ?? ((run: () => void) => setTimeout(run, 200));
  const next = async () => {
    const [section] = waiting.keys();
    if (!section) return;
    await load(section);
    whenIdle(next);
  };
  setTimeout(() => whenIdle(next), 1500);
}
