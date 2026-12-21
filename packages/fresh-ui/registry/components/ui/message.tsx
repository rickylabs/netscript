/**
 * @component Message
 * @layer 2
 * @depends theme-seed
 * @description Chat message with author, time, text, code, charts, tool calls and suggested
 * replies. The app can add content and actions.
 */

import type { ComponentChildren, HTMLAttributes, VNode } from 'preact';
import { cn } from '../../lib/cn.ts';
import { Avatar } from './avatar.tsx';
import { CitationChip } from './citation-chip.tsx';
import { CodeBlock } from './code-block.tsx';
import { ToolCallCard, type ToolCallStatus } from './tool-call-card.tsx';

export type MessageRole = 'user' | 'assistant' | 'system';

export interface MessageAuthor {
  name: string;
  initials?: string;
  agent?: boolean;
}

export interface MessageChart {
  type: 'chart';
  title?: string;
  sub?: string;
  data: {
    label: string;
    value: number;
    tone?: 'primary' | 'success' | 'warning' | 'destructive' | 'secondary';
  }[];
  unit?: string;
  variant?: 'bar' | 'column';
}

export type MessageBlock =
  | MessageChart
  | { type: 'code'; code: string; filename?: string; lang?: string };

export interface MessageTool {
  name: string;
  args?: string;
  result?: string;
  status: ToolCallStatus;
  defaultOpen?: boolean;
}

export interface MessageData {
  role: MessageRole;
  author: MessageAuthor;
  time?: string;
  model?: string;
  body?: string;
  blocks?: MessageBlock[];
  tools?: MessageTool[];
  followups?: string[];
  /** Show the typing indicator instead of a body (assistant in-progress). */
  pending?: boolean;
}

/**
 * Wiring for citations + follow-ups shared with the surrounding thread.
 */
export interface MessageCtx {
  activeCite?: number;
  onCite?: (index: number) => void;
  onFollowup?: (text: string) => void;
}

const INLINE = /(\*\*([^*]+)\*\*)|(`([^`]+)`)|(\[(\d+)\])/g;

/**
 * Turns a string with `**bold**`, `` `code` ``, and `[n]` citation markers into
 * an array of text + element nodes. Exported for reuse in other prose surfaces.
 */
export function renderInline(text: string, ctx?: MessageCtx): (string | VNode)[] {
  const nodes: (string | VNode)[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  INLINE.lastIndex = 0;
  while ((match = INLINE.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    if (match[2] !== undefined) {
      nodes.push(<strong>{match[2]}</strong>);
    } else if (match[4] !== undefined) {
      nodes.push(
        <code class='ns-inline-code' data-part='root' data-scope='inline-code'>
          {match[4]}
        </code>,
      );
    } else if (match[6] !== undefined) {
      const index = Number(match[6]);
      nodes.push(
        <CitationChip index={index} active={ctx?.activeCite === index} onClick={ctx?.onCite} />,
      );
    }
    last = INLINE.lastIndex;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

/**
 * Animated "assistant is typing" indicator.
 */
export function TypingIndicator(): VNode {
  return (
    <span
      class='ns-typing'
      data-part='root'
      data-scope='typing'
      role='status'
      aria-label='Assistant is typing'
    >
      <span></span>
      <span></span>
      <span></span>
    </span>
  );
}

function renderBlock(block: MessageBlock, Chart?: MessageProps['chart']): VNode {
  if (block.type === 'chart') {
    if (Chart) return <Chart {...block} />;
    return (
      <div>
        {block.title && <strong>{block.title}</strong>}
        {block.sub && <p>{block.sub}</p>}
        <dl>
          {block.data.map(({ label, value }, index) => (
            <div key={index}>
              <dt>{label}</dt>
              <dd>{value}{block.unit}</dd>
            </div>
          ))}
        </dl>
      </div>
    );
  }
  return <CodeBlock code={block.code} filename={block.filename} lang={block.lang} />;
}

interface MessageProps extends Omit<HTMLAttributes<HTMLDivElement>, 'class' | 'children'> {
  message: MessageData;
  /** Draw chart blocks with this component. By default, show the values as a list. */
  chart?: (block: MessageChart) => VNode;
  ctx?: MessageCtx;
  /** Content below the text, such as rendered Markdown or an approval. */
  children?: ComponentChildren;
  /** Buttons or forms below the message, such as one that copies it. */
  actions?: ComponentChildren;
  class?: string;
}

/**
 * Renders a single chat message.
 */
export function Message(
  { message, ctx, chart, children, actions, class: className, ...props }: MessageProps,
): VNode {
  const { role, author, time, model, body, blocks, tools, followups, pending } = message;

  return (
    <div
      {...props}
      class={cn('ns-message', className)}
      data-role={role}
      data-part='root'
      data-scope='message'
    >
      <div class='ns-message__avatar' data-part='avatar' data-scope='message'>
        <Avatar name={author.name} initials={author.initials} agent={author.agent} size='sm' />
      </div>
      <div class='ns-message__main' data-part='main' data-scope='message'>
        <div class='ns-message__head' data-part='head' data-scope='message'>
          <span class='ns-message__author' data-part='author' data-scope='message'>
            {author.name}
          </span>
          {model
            ? (
              <span class='ns-message__model' data-part='model' data-scope='message'>
                {model}
              </span>
            )
            : null}
          {time
            ? <span class='ns-message__time' data-part='time' data-scope='message'>{time}</span>
            : null}
        </div>
        <div class='ns-message__body' data-part='body' data-scope='message'>
          <div
            data-part='root'
            data-scope='bubble'
            data-variant='default'
            data-align={role === 'user' ? 'end' : 'start'}
            style={{ display: 'contents' }}
          >
            {pending ? <TypingIndicator /> : null}
            {body
              ? (
                <p class='ns-message__text' data-part='text' data-scope='message'>
                  {renderInline(body, ctx)}
                </p>
              )
              : null}
            {blocks?.map((block, index) => <div key={`b${index}`}>{renderBlock(block, chart)}
            </div>)}
            {tools?.map((tool, index) => (
              <ToolCallCard
                key={`t${index}`}
                name={tool.name}
                args={tool.args}
                result={tool.result}
                status={tool.status}
                defaultOpen={tool.defaultOpen}
              />
            ))}
            {children}
          </div>
        </div>
        {followups && followups.length
          ? (
            <div
              class='ns-message__followups ns-cluster'
              data-gap='sm'
              data-part='followups'
              data-scope='message'
            >
              {followups.map((followup, index) => (
                <button
                  key={`f${index}`}
                  type='button'
                  class='ns-pill'
                  data-part='root'
                  data-scope='pill'
                  onClick={() => ctx?.onFollowup?.(followup)}
                >
                  {followup}
                </button>
              ))}
            </div>
          )
          : null}
        {actions
          ? (
            <div class='ns-message__actions' data-part='actions' data-scope='message'>
              {actions}
            </div>
          )
          : null}
      </div>
    </div>
  );
}
