/** A button that copies a text. Its icon turns into a check. */
import type { VNode } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { Icon } from './icons.tsx';
import { show } from './state.ts';

const SHOWN_MS = 1600;

interface CopyProps {
  readonly text: () => string;
  readonly label: string;
  /** The name for a screen reader, where the label is too short. */
  readonly name?: string;
  readonly strong?: boolean;
  /** The whole text stands beside the button. */
  readonly isShown?: boolean;
}

export function Copy({ text, label, name, strong, isShown }: CopyProps): VNode {
  const [isDone, setDone] = useState(false);
  const timer = useRef(0);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text());
    } catch {
      return show({
        notice: {
          text: 'The browser blocked the clipboard. Select the text to copy it.',
          copy: isShown ? undefined : text(),
        },
      });
    }
    setDone(true);
    show({ said: 'Copied' });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setDone(false), SHOWN_MS);
  };
  return (
    <button
      type='button'
      class={strong ? 'btn btn--ink btn--s' : 'btn btn--s'}
      aria-label={name}
      onClick={copy}
    >
      <span class='swap' data-on={isDone || undefined}>
        <Icon name='copy' size={19} />
        <Icon name='check' size={19} />
      </span>
      {label}
    </button>
  );
}
