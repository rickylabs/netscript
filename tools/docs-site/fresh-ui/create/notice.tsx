/** What did not work, and how to go on. It rises out of the upper edge of the front. */
import type { VNode } from 'preact';
import { Icon } from './icons.tsx';
import { show, state } from './state.ts';

export function NoticeStrip(): VNode {
  const { notice } = state;
  return (
    <div class='notice' role='alert'>
      {notice && (
        <div class='notice__in' key={notice.text}>
          <p>{notice.text}</p>
          {notice.action && (
            <button
              type='button'
              onClick={() => {
                show({ notice: undefined });
                notice.action!.run();
              }}
            >
              {notice.action.label}
            </button>
          )}
          <button
            type='button'
            class='icon'
            aria-label='Close the message'
            onClick={() => show({ notice: undefined })}
          >
            <Icon name='close' size={19} />
          </button>
        </div>
      )}
    </div>
  );
}
