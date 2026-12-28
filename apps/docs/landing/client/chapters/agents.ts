/** Agents: the chat, the views of a model, the parts of an agent, and the search of its tools. */
import { startAgentMap } from '../agents/agent-map.ts';
import { startChat } from '../agents/chat.ts';
import { startFinder } from '../agents/finder.ts';
import { startViews } from '../agents/views.ts';

export function start(section: HTMLElement): void {
  startChat(section.querySelector<HTMLElement>('.chat')!);
  startViews(section.querySelector<HTMLElement>('.views')!);
  startAgentMap(section.querySelector<HTMLElement>('.agent-map')!);
  startFinder(section.querySelector<HTMLElement>('.finder')!);
}
