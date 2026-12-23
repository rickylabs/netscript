/**
 * The type of a name. A name in the code shows what the compiler knows about it: with the mouse,
 * with a tap, or with the arrow keys in a focused block.
 */
import type { CodePiece, TypeCard } from '../model.ts';
import { pieceClass } from '../syntax.ts';
import { readJson } from './files.ts';

const NAME = '[data-type]';
const CODE = 'pre.code';
/** A name is as high as its line. A finger may miss it by half a fingertip. */
const FINGER = 22;

/** The colours of a piece of code, as on the server. */
export function paint(lines: TypeCard['signature']): DocumentFragment {
  const out = document.createDocumentFragment();
  const add = ([text, syntax]: CodePiece) => {
    const name = pieceClass(syntax);
    if (!name) return out.append(text);
    const piece = document.createElement('i');
    piece.className = name;
    piece.textContent = text;
    out.append(piece);
  };
  for (const [index, line] of lines.entries()) {
    if (index > 0) out.append('\n');
    line.forEach(add);
  }
  return out;
}

export function connectTypeCards(address: string): void {
  const card = document.createElement('div');
  card.id = 'type';
  card.hidden = true;
  card.setAttribute('role', 'tooltip');
  document.body.append(card);

  // The file is large, so the page gets it when a visitor comes near the code.
  let types: Promise<readonly TypeCard[]> | undefined;
  // Without the file a name has no card, and the next one asks for it again.
  const load = () =>
    types ??= readJson<readonly TypeCard[]>(address).catch(() => {
      types = undefined;
      return [];
    });
  let shown: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function hide(): void {
    clearTimeout(timer);
    if (!shown) return;
    shown.removeAttribute('data-on');
    shown.closest(CODE)?.removeAttribute('aria-describedby');
    shown = null;
    card.hidden = true;
  }

  async function show(name: HTMLElement): Promise<void> {
    clearTimeout(timer);
    if (name === shown) return;
    hide();
    shown = name;
    name.dataset.on = '';
    const type = (await load())[Number(name.dataset.type)];
    // The visitor may have gone on to the next name.
    if (shown !== name) return;
    if (!type) return hide();
    fill(type, name.closest<HTMLElement>(CODE)!);
    place(name);
  }

  function fill({ signature, text, from }: TypeCard, block: HTMLElement): void {
    const code = (lines: TypeCard['signature'], className = 'code') => {
      const block = document.createElement('pre');
      block.className = className;
      block.appendChild(document.createElement('code')).append(paint(lines));
      return block;
    };
    const parts: HTMLElement[] = [code(signature)];
    if (text) {
      const sentence = document.createElement('p');
      sentence.textContent = text;
      parts.push(sentence);
    }
    if (from) {
      parts.push(code([[['from', 'keyword'], [' '], [`'${from}'`, 'string']]], 'code type__at'));
    }
    card.replaceChildren(...parts);
    // The card has the colours of the other scheme, so it stands out on light and on dark.
    const [red] = getComputedStyle(block).color.match(/\d+/) ?? ['0'];
    card.className = Number(red) > 128 ? 'type paper' : 'type night';
    card.hidden = false;
    block.setAttribute('aria-describedby', card.id);
  }

  function place(name: HTMLElement): void {
    const box = name.getClientRects()[0];
    if (!box) return hide();
    const { clientWidth } = document.documentElement;
    const { offsetWidth, offsetHeight } = card;
    const margin = clientWidth < 600 ? 16 : 24;
    const isOver = box.bottom + offsetHeight + 12 > innerHeight && box.top - offsetHeight - 6 > 72;
    const top = isOver ? box.top - offsetHeight - 6 : box.bottom + 6;
    const left = Math.max(margin, Math.min(box.left - 16, clientWidth - margin - offsetWidth));
    card.style.left = `${left}px`;
    card.style.top = `${scrollY + top}px`;
  }

  /** The name under a finger, or the nearest one within half a fingertip. */
  function nameNear({ target, pointerType, clientX, clientY }: PointerEvent): HTMLElement | null {
    const block = (target as Element).closest(CODE);
    if (!block || pointerType === 'mouse' || !clientX) return null;
    let nearest: HTMLElement | null = null;
    let least = FINGER;
    for (const name of block.querySelectorAll<HTMLElement>(NAME)) {
      for (const { left, right, top, bottom } of name.getClientRects()) {
        const away = Math.hypot(
          Math.max(left - clientX, 0, clientX - right),
          Math.max(top - clientY, 0, clientY - bottom),
        );
        if (away > least) continue;
        least = away;
        nearest = name;
      }
    }
    return nearest;
  }

  const nameAt = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<HTMLElement>(`${CODE} ${NAME}`) : null;

  addEventListener('pointerover', ({ target, pointerType }) => {
    if (pointerType !== 'mouse' || !(target instanceof Element)) return;
    clearTimeout(timer);
    if (target.closest(CODE)) void load();
    const name = nameAt(target);
    if (name) timer = setTimeout(show, shown ? 60 : 160, name);
    else if (shown && !card.contains(target)) timer = setTimeout(hide, 160);
  });
  addEventListener('click', (event) => {
    const name = nameAt(event.target) ?? nameNear(event as PointerEvent);
    if (name && name !== shown) void show(name);
    else if (!card.contains(event.target as Node)) hide();
  });
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape') return hide();
    const block = event.target instanceof Element && event.target.closest(CODE);
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!block || !step || event.altKey || event.ctrlKey || event.metaKey) return;
    // A phone folds some lines of a long sample.
    const names = [...block.querySelectorAll<HTMLElement>(NAME)]
      .filter((name) => name.getClientRects().length > 0);
    const current = shown ? names.indexOf(shown) : -1;
    const next = names[current >= 0 ? current + step : step > 0 ? 0 : names.length - 1];
    if (!next) return;
    event.preventDefault();
    next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    void show(next);
  });
  addEventListener('focusout', ({ target }) => {
    if (target instanceof Element && target.matches(CODE)) hide();
  });
  addEventListener('resize', hide);
}
