/** The small controls that the whole page shares: the marks of a choice, and the copy buttons. */
import { behindChoice, type ChoiceMark, choiceMark, underWords } from './choice-mark.ts';

/** Give every group of choices its drop. */
export function connectChoices(): void {
  for (const group of document.querySelectorAll<HTMLElement>('.words')) {
    const height = group.matches('.words--s') ? 2.5 : 3.5;
    choiceMark(group, { height, bead: height + 2, spot: underWords(height, 3) });
  }
  for (const group of document.querySelectorAll<HTMLElement>('.toggle')) {
    choiceMark(group, { height: 0, bead: 0, thin: .74, spot: behindChoice });
  }

  // In a list of links the drop goes to the one under the pointer.
  const hover = matchMedia('(hover: hover)');
  for (const group of document.querySelectorAll<HTMLElement>('.index')) {
    followPointer(
      group,
      choiceMark(group, {
        bead: 5,
        current: () =>
          group.querySelector('a:focus-visible') ??
            (hover.matches ? group.querySelector('a:hover') : null),
        spot: ({ x, y, width }) => [x + 1.5, y + .5, x + width - 1.5, y + .5],
      }),
    );
  }
  const chapters = document.querySelector<HTMLElement>('.toc .wrap')!;
  followPointer(
    chapters,
    choiceMark(chapters, {
      bead: 5,
      current: () => chapters.querySelector('a:hover') ?? chapters.querySelector('a[aria-current]'),
      spot: underWords(3, 4),
    }),
  );
}

function followPointer(group: HTMLElement, mark: ChoiceMark): void {
  for (const type of ['pointerover', 'pointerleave', 'focusin', 'focusout']) {
    group.addEventListener(type, () => mark.place());
  }
}

const STEPS: Readonly<Record<string, number>> = { ArrowRight: 1, ArrowLeft: -1 };

/** Show the panel of a tab. The arrow keys go from tab to tab. `show` gets the place of the tab. */
export function connectTabs(list: HTMLElement, show: (index: number) => void): void {
  const tabs = [...list.querySelectorAll<HTMLButtonElement>('[role=tab]')];
  const panel = document.getElementById(tabs[0].getAttribute('aria-controls')!)!;
  const choose = (index: number) => {
    for (const [other, tab] of tabs.entries()) {
      tab.ariaSelected = `${other === index}`;
      tab.tabIndex = other === index ? 0 : -1;
    }
    panel.setAttribute('aria-labelledby', tabs[index].id);
    show(index);
  };
  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', () => choose(index));
    tab.addEventListener('keydown', ({ key }) => {
      if (!STEPS[key]) return;
      const next = (index + STEPS[key] + tabs.length) % tabs.length;
      choose(next);
      tabs[next].focus();
    });
  }
}

/** Mark the pressed button of a group. */
export function press(buttons: Iterable<HTMLButtonElement>, value: string): void {
  for (const button of buttons) button.ariaPressed = `${button.value === value}`;
}

/** Copy the command next to a button, and say so. */
export function connectCopyButtons(): void {
  const status = document.createElement('p');
  status.className = 'sr';
  status.setAttribute('role', 'status');
  document.body.append(status);
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
    button.addEventListener('click', async () => {
      const text = button.parentElement!.querySelector('code')!.textContent;
      // Without the clipboard the reader can still select the text.
      await navigator.clipboard?.writeText(text).catch(() => {});
      status.textContent = 'Copied';
      const icon = button.firstElementChild!;
      icon.toggleAttribute('data-on', true);
      setTimeout(() => {
        icon.removeAttribute('data-on');
        status.textContent = '';
      }, 1600);
    });
  }
}
