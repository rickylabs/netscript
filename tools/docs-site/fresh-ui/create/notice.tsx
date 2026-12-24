/** What did not work, and how to go on. It rises out of the upper edge of the front. */
import type { VNode } from 'preact';
import { useLayoutEffect } from 'preact/hooks';
import { Icon } from './icons.tsx';
import { show, state } from './state.ts';

export function NoticeStrip(): VNode {
  const notice = state.notice ?? state.unopened;
  const close = (): void => show(state.notice ? { notice: undefined } : { unopened: undefined });
  // The command and the links stand below the front, so a message can come out of sight.
  useLayoutEffect(() => {
    if (notice) document.querySelector('.notice')!.scrollIntoView({ block: 'nearest' });
  }, [notice]);
  return (
    <div class='notice' role='alert'>
      {notice && (
        <div class='notice__in' key={notice.text}>
          <p>
            {notice.text} {notice.copy && <b>{notice.copy}</b>}
          </p>
          {notice.action && (
            <button
              type='button'
              onClick={() => {
                close();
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
            onClick={close}
          >
            <Icon name='close' size={19} />
          </button>
        </div>
      )}
    </div>
  );
}
