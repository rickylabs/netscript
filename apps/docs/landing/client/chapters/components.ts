/** Real components that follow the values which the reader picks. */
import { formatThemeCode } from '@netscript/fresh-ui/theme';
import { isDark, onScheme } from '../../../client/theme.ts';
import {
  BASE_THEME,
  commandOf,
  FIRST_PICKS,
  type FormName,
  FORMS,
  type Forms,
  PLAYED,
  PLAYED_FORMS,
  settingsOf,
  type ValueName,
  VALUES,
} from '../../data/components.ts';
import { FIRST_SOURCE, presetCommand, SOURCES, TOKEN_TARGETS } from '../../data/tokens.ts';
import { choiceMark, underWords } from '../choice-mark.ts';
import { press } from '../controls.ts';
import { addressOf, readText } from '../files.ts';
import { calm, player, whenNear, whenSeen } from '../motion.ts';
import { sheetSettled } from '../reveal.ts';
import { RiverDrawing } from '../tokens/drawing.ts';
import type { DrawWall } from '../wall/mount.tsx';

/** The fonts of the choices. The page has the one of the theme already. */
const FONTS = ['manrope', 'figtree', 'newsreader', 'hanken-grotesk', 'fredoka', 'nunito'];
/** A change goes through the wall like a wave, so many pixels in a millisecond. */
const WAVE = 1.7;
const MORPH_MS = 640;

export function start(section: HTMLElement): void {
  const load = connectValues(section, connectTokens(section));
  whenNear(section, async () => {
    try {
      await load();
    } catch (error) {
      // Without its components the figure has nothing to show.
      console.error(error);
      section.querySelector<HTMLElement>('.own')!.hidden = true;
    }
  });
}

/** The values answer at once. Returns how to load the components, which then take the values. */
function connectValues(
  section: HTMLElement,
  showTokens: (code: string) => void,
): () => Promise<void> {
  const host = section.querySelector<HTMLElement>('.own__wall')!;
  const command = section.querySelector<HTMLElement>('.own__command code')!;
  const builder = section.querySelector<HTMLAnchorElement>('.own__command a')!;
  const groups = [...section.querySelectorAll<HTMLElement>('.own__value')];
  const picks: Record<ValueName, string> = { ...FIRST_PICKS };
  let forms: Forms = {};
  let draw = () => {};

  /** The parts of the wall. Each of them is the root of a theme. */
  let stages: HTMLElement[] = [];
  function dress(stage: HTMLElement): void {
    stage.dataset.scheme = isDark() ? 'dark' : 'light';
    for (const { name } of VALUES) stage.setAttribute(`data-value-${name}`, picks[name]);
    for (const name of Object.keys(FORMS) as FormName[]) {
      const form = forms[name];
      if (form) stage.setAttribute(`data-form-${name}`, form);
      else stage.removeAttribute(`data-form-${name}`);
    }
  }

  const waiting = new Map<HTMLElement, ReturnType<typeof setTimeout>>();
  /** Dress the parts again. The ones near `from` change first. */
  function change(from: Element): void {
    const settings = settingsOf(picks, forms);
    const code = formatThemeCode({ theme: BASE_THEME, settings });
    writeCommand(command, commandOf(settings));
    const address = new URL(builder.href);
    address.searchParams.set('preset', code);
    builder.href = address.href;
    showTokens(code);

    const { x, y, width, height } = from.getBoundingClientRect();
    for (const stage of stages) {
      const box = stage.getBoundingClientRect();
      const far = Math.hypot(
        box.x + box.width / 2 - x - width / 2,
        box.y + box.height / 2 - y - height / 2,
      );
      clearTimeout(waiting.get(stage));
      if (calm.matches) {
        dress(stage);
        continue;
      }
      const morph = () => {
        stage.toggleAttribute('data-morph', true);
        dress(stage);
        waiting.set(stage, setTimeout(() => stage.removeAttribute('data-morph'), MORPH_MS));
      };
      waiting.set(stage, setTimeout(morph, far / WAVE));
    }
  }

  function pick(name: ValueName, id: string): void {
    picks[name] = id;
    const group = groups.find(({ dataset }) => dataset.value === name)!;
    press(group.querySelectorAll('button'), id);
    const { label } = VALUES.find((value) => value.name === name)!.choices.find((choice) =>
      choice.id === id
    )!;
    group.querySelector('b')!.textContent = label;
    change(group);
  }

  function nextForm(name: FormName, from: Element): void {
    const all: readonly string[] = FORMS[name];
    const next = all[forms[name] ? all.indexOf(forms[name]) + 1 : 0];
    const { [name]: _, ...others } = forms;
    forms = next ? { ...others, [name]: next } : others;
    draw();
    change(from);
  }

  const play = player();
  /** The reader has picked something, so the example stops or doesn't begin. */
  let taken = false;
  function takeOver(): void {
    taken = true;
    play(() => Promise.resolve());
  }
  for (const group of groups) {
    const choices = group.querySelector<HTMLElement>('.own__choices')!;
    choiceMark(choices, { height: 3, bead: 5, spot: underWords(3, 2) });
    group.addEventListener('click', ({ target }) => {
      const button = (target as Element).closest('button');
      if (!button) return;
      takeOver();
      pick(group.dataset.value as ValueName, button.value);
    });
  }
  const showValue = connectNames(section, takeOver);
  const connectRow = connectKinds(section, takeOver);

  /** Pick a few values and a form, as an example. */
  function playExample(wall: ShadowRoot): void {
    if (taken) return;
    if (calm.matches) {
      for (const [name, id] of PLAYED) pick(name, id);
      nextForm(PLAYED_FORMS[0].form, host);
      return;
    }
    play(async (pause) => {
      await pause(500);
      for (const [name, id] of PLAYED) {
        showValue(name);
        pick(name, id);
        await pause(1100);
      }
      const next = PLAYED_FORMS.map(({ form, part }) => ({
        form,
        part: wall.querySelector(`.part--${part}`)!,
      })).find(({ part }) => isWhole(part));
      if (next) nextForm(next.form, next.part);
    });
  }

  return async () => {
    const sheet = new CSSStyleSheet();
    const [text, module] = await Promise.all([
      readText('wall.css'),
      import(/* @vite-ignore */ addressOf('wall.js')) as Promise<{ draw: DrawWall }>,
    ]);
    FONTS.forEach(loadFont);
    sheet.replaceSync(text);
    const wall = host.attachShadow({ mode: 'open' });
    wall.adoptedStyleSheets = [sheet];
    const onNext = (name: FormName, from: Element) => {
      takeOver();
      nextForm(name, from);
    };
    draw = () => module.draw(wall, { forms, onNext });
    draw();
    stages = [...wall.querySelectorAll<HTMLElement>('[data-part-theme]')];
    stages.forEach(dress);
    onScheme(() => stages.forEach(dress));
    connectRow(wall);
    whenSeen(host, () => playExample(wall), .45);
  };
}

/** Whether all of an element is on the screen. */
function isWhole(element: Element): boolean {
  const { left, right, top, bottom } = element.getBoundingClientRect();
  return left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight;
}

/** The options of a command and the values of a theme stay in one piece at the end of a line. */
function writeCommand(field: HTMLElement, command: string): void {
  const whole = (text: string) => {
    const piece = document.createElement('span');
    piece.className = 'flag';
    piece.textContent = text;
    return piece;
  };
  const [name, ...options] = command.split(/ (?=--)/);
  const [start, file] = name.split(/(?=\{)/);
  field.replaceChildren(
    start,
    ...(file ? [document.createElement('wbr'), whole(file)] : []),
    ...options.flatMap((option) => {
      const [, flag, code] = /^(--preset )(ns\d_.+)$/.exec(option) ?? [];
      if (code) {
        const values = code.split(/(?<=\.)/).flatMap((value) => [
          document.createElement('wbr'),
          whole(value),
        ]);
        return [` ${flag}`, ...values];
      }
      return option.length > 34 ? [` ${option}`] : [' ', whole(option)];
    }),
  );
}

/** The figure of the design tokens. Returns how to show the theme that the reader has now. */
function connectTokens(section: HTMLElement): (code: string) => void {
  const river = section.querySelector<HTMLElement>('.river')!;
  const field = river.querySelector<HTMLElement>('.river__field')!;
  const buttons = river.querySelectorAll<HTMLButtonElement>('.river__from button');
  const text = river.querySelector('.river__source p')!;
  const command = river.querySelector<HTMLElement>('.field code')!;
  const drawing = new RiverDrawing(field, SOURCES.length, TOKEN_TARGETS.length, FIRST_SOURCE);
  let current = FIRST_SOURCE;
  let code = formatThemeCode({ theme: BASE_THEME, settings: {} });

  const show = () => {
    text.textContent = SOURCES[current].text;
    writeCommand(command, SOURCES[current].command ?? presetCommand(code));
  };
  for (const button of buttons) {
    button.addEventListener('click', () => {
      current = Number(button.value);
      press(buttons, button.value);
      show();
      drawing.run(current);
    });
  }
  whenSeen(field, () => drawing.run(), .6);

  return (next) => {
    code = next;
    if (!SOURCES[current].command) show();
    // The body has the values that the reader picked.
    for (const slot of river.querySelectorAll<HTMLElement>('.river__values > span')) {
      const picked = section.querySelector(
        `.own__value[data-value='${slot.dataset.value}'] [aria-pressed='true']`,
      )!;
      slot.replaceChildren(picked.firstElementChild!.cloneNode(true));
    }
  };
}

/** On a narrow screen one value has its choices on the screen. Returns how to show another one. */
function connectNames(section: HTMLElement, takeOver: () => void): (name: ValueName) => void {
  const names = section.querySelector<HTMLElement>('#own-names')!;
  const values = [...section.querySelectorAll<HTMLElement>('.own__value')];
  const showValue = (name: ValueName) => {
    press(names.querySelectorAll('button'), name);
    for (const value of values) value.toggleAttribute('data-on', value.dataset.value === name);
  };
  names.addEventListener('click', ({ target }) => {
    const button = (target as Element).closest('button');
    if (!button) return;
    takeOver();
    showValue(button.value as ValueName);
  });
  showValue(VALUES[0].name);
  return showValue;
}

/**
 * On a narrow screen one kind of component is on the screen. A kind can be picked at once. Returns
 * how to connect the row of components when it is there.
 */
function connectKinds(section: HTMLElement, takeOver: () => void): (wall: ShadowRoot) => void {
  const buttons = section.querySelectorAll<HTMLButtonElement>('#own-groups button');
  let picked = '';
  let show = (kind: string, _behavior: ScrollBehavior): void => press(buttons, kind);
  for (const { value } of buttons) picked ||= value;
  const first = picked;
  for (const button of buttons) {
    button.addEventListener('click', () => {
      takeOver();
      picked = button.value;
      show(picked, calm.matches ? 'auto' : 'smooth');
    });
  }
  return (wall) => {
    const row = wall.querySelector<HTMLElement>('.wall')!;
    const columns = [...wall.querySelectorAll<HTMLElement>('.panel')];
    show = (kind, behavior) => {
      const column = columns.find(({ dataset }) => dataset.group === kind)!;
      row.scrollTo({ left: column.offsetLeft - columns[0].offsetLeft, behavior });
    };
    row.addEventListener('scroll', () => {
      if (row.scrollLeft) takeOver();
      const middle = row.scrollLeft + row.clientWidth / 2;
      const current = columns.findLast(({ offsetLeft }) => offsetLeft < middle) ?? columns[0];
      press(buttons, current.dataset.group!);
    }, { passive: true });
    if (picked !== first) show(picked, 'auto');
  };
}

/** A font that does not load leaves the one of the system. */
async function loadFont(name: string): Promise<void> {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `${
    document.querySelector<HTMLElement>('#main')!.dataset.base
  }assets/fonts/catalog/${name}.css`;
  document.head.append(link);
  await sheetSettled(link);
}
