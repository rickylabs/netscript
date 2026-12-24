/** A chat with one tool call. The role of the user decides the answer. */
import { ANSWERS, type ChatState } from '../../data/agents.ts';
import { press } from '../controls.ts';
import { calm, player } from '../motion.ts';
import { writeCode } from '../paint.ts';

const FORBIDDEN = 403;

export function startChat(figure: HTMLElement): void {
  const roles = figure.querySelectorAll<HTMLButtonElement>('.words button');
  const role = figure.querySelector('[data-role]')!;
  const badge = figure.querySelector<HTMLElement>('.badge')!;
  const result = figure.querySelector('[data-result]')!;
  const ask = figure.querySelector<HTMLElement>('.call__ask')!;
  const answer = figure.querySelector('[data-answer]')!;
  const asksToo = figure.querySelector<HTMLElement>('[data-asks]')!;
  const ways = [...figure.querySelectorAll<HTMLElement>('.chat__ways dd')];
  const play = player();

  /** `moves` names what is new: the whole call, or only the last step of it. */
  function show(state: ChatState, moves: 'all' | 'last'): void {
    const { badge: word, result: value, text, status, agent } = ANSWERS[state];
    const asRole = state === 'viewer' ? 'viewer' : 'admin';
    press(roles, asRole);
    role.textContent = asRole;
    badge.textContent = word;
    badge.dataset.tone = status === FORBIDDEN ? 'wrong' : agent ? 'waiting' : 'done';
    writeCode(result, value);
    ask.hidden = state !== 'admin';
    asksToo.hidden = asRole !== 'admin';
    for (const [index, way] of ways.entries()) {
      const own = index === ways.length - 1 ? agent : undefined;
      way.textContent = own ?? `${status}`;
      way.toggleAttribute('data-waits', own !== undefined);
    }
    if (calm.matches) {
      answer.textContent = text;
      return;
    }
    figure.removeAttribute('data-play');
    void figure.offsetWidth; // The animations start again.
    figure.dataset.play = moves;
    write(text);
  }

  function write(text: string): void {
    const words = text.split(' ');
    answer.textContent = '\u00a0';
    play(async (pause) => {
      await pause(480);
      for (let count = 1; count <= words.length; count++) {
        answer.textContent = words.slice(0, count).join(' ');
        await pause(46);
      }
    });
  }

  for (const button of roles) {
    button.addEventListener('click', () => show(button.value as ChatState, 'all'));
  }
  for (const button of ask.querySelectorAll('button')) {
    button.addEventListener('click', () => {
      show(button.value as ChatState, 'last');
      // The pressed button is gone, so the focus goes to where the reader can start again.
      roles[0].focus({ preventScroll: true });
    });
  }
}
