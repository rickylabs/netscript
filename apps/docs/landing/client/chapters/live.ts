/** Live data: the log of the database, its receivers, and the rows of an open page. */
import { type Change, LIVE_NEWS, MEMBERS } from '../../data/live.ts';
import { ChangeLog } from '../live/model.ts';
import { LogPicture } from '../live/picture.ts';
import { calm, whenSeen } from '../motion.ts';

/** Milliseconds between two deliveries. A long queue goes faster. */
const PACE = { receiver: 230, commit: 340, rush: 130 } as const;
const RUSH_FROM = 4;
const FIRST_WRITE_MS = 380;
const RESTART_MS = 620;

export function start(section: HTMLElement): void {
  const figure = section.querySelector<HTMLElement>('.live')!;
  const rows = figure.querySelector('.open ul')!;
  const news = figure.querySelector('.live__controls p')!;
  const [write, stream] = figure.querySelectorAll('button');
  const log = new ChangeLog();
  const picture = new LogPicture(figure, log);
  const members = new Map(MEMBERS.map((member) => [member.id, member]));
  let timer: ReturnType<typeof setTimeout> | undefined;

  function show({ id, role, name }: Change): void {
    if (role) members.set(id, { id, role, name: name ?? members.get(id)?.name ?? id });
    else members.delete(id);
    rows.replaceChildren(...Array.from(members.values(), (member) => {
      const [row, title, value] = ['li', 'b', 'span'].map((tag) => document.createElement(tag));
      title.textContent = member.name;
      value.textContent = member.role;
      row.append(title, value);
      if (member.id === id) {
        row.toggleAttribute('data-new', true);
        setTimeout(() => row.removeAttribute('data-new'), 500);
      }
      return row;
    }));
  }

  /** Bring the next commit to the next receiver, until nothing waits. */
  function deliver(): void {
    timer = undefined;
    const next = log.deliver();
    if (!next) {
      if (log.isStreamUp) news.textContent = LIVE_NEWS.done;
      return;
    }
    const { receiver, change, isLast } = next;
    picture.send(receiver, receiver === 0 ? () => show(change) : undefined);
    picture.update();
    const pace = log.behind >= RUSH_FROM ? PACE.rush : isLast ? PACE.commit : PACE.receiver;
    timer = setTimeout(deliver, calm.matches ? 0 : pace);
  }

  function switchStream(): void {
    log.isStreamUp = !log.isStreamUp;
    stream.textContent = log.isStreamUp ? 'Stop the stream' : 'Start the stream';
    news.textContent = log.isStreamUp ? LIVE_NEWS.started : LIVE_NEWS.stopped;
    clearTimeout(timer);
    timer = undefined;
    picture.update();
    if (log.isStreamUp) timer = setTimeout(deliver, calm.matches ? 0 : RESTART_MS);
  }

  write.addEventListener('click', () => {
    log.write();
    picture.update();
    news.textContent = log.isStreamUp ? LIVE_NEWS.written : LIVE_NEWS.kept;
    if (log.isStreamUp) timer ??= setTimeout(deliver, calm.matches ? 0 : FIRST_WRITE_MS);
  });
  stream.addEventListener('click', switchStream);

  let isUsed = false;
  for (const type of ['pointerdown', 'keydown']) {
    figure.addEventListener(type, () => isUsed = true, { once: true });
  }
  if (!calm.matches) {
    whenSeen(figure, () =>
      setTimeout(() => {
        if (!isUsed) switchStream();
      }, 1800), .6);
  }

  let width = 0;
  new ResizeObserver(() => {
    if (figure.clientWidth === width) return;
    width = figure.clientWidth;
    picture.settle();
  }).observe(figure);
  void document.fonts.ready.then(() => picture.settle());
}
