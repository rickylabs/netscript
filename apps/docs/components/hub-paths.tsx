import { Icon } from '@netscript/fresh-ui/primitives';
import type { ComponentChildren, VNode } from 'preact';
import type { HubPath } from '../content/hub-model.ts';
import { beadPath } from '../content/system-figure.ts';

/**
 * A titled part that is closed on a phone. On a wide window its content always shows, and the
 * title is then no control.
 */
export function Fold(
  { title, wideTitle = title, isOpen, children }: {
    title: string;
    wideTitle?: ComponentChildren;
    isOpen?: boolean;
    children: ComponentChildren;
  },
): VNode {
  return (
    <>
      <h3 class='hub-fold__title'>{wideTitle}</h3>
      <details class='hub-fold' open={isOpen}>
        <summary>
          <h3>{title}</h3>
          <Icon name='chevron-down' size={18} />
        </summary>
        {children}
      </details>
    </>
  );
}

/** The number of a step on the strand. Each step brings its own piece, however tall its text is. */
function Step({ index, count }: { index: number; count: number }): VNode {
  const path = beadPath(12, 17, 11, { above: index > 0, below: index < count - 1 });
  return (
    <svg class='hub-step' viewBox='0 0 24 44' width='24' height='44' aria-hidden='true'>
      <path d={path} />
      <text x='12' y='21.6' text-anchor='middle'>{index + 1}</text>
    </svg>
  );
}

/** The ways through the documentation, with their steps in order. */
export function Paths({ paths }: { paths: readonly HubPath[] }): VNode {
  return (
    <div class='hub-paths'>
      {paths.map(({ title, steps }, i) => (
        <section key={title}>
          <Fold title={title} isOpen={!i}>
            <ol>
              {steps.map(({ name, href, line }, i) => (
                <li key={href}>
                  <Step index={i} count={steps.length} />
                  <a href={href}>
                    <b>{name}</b>
                    <small>{line}</small>
                  </a>
                </li>
              ))}
            </ol>
          </Fold>
        </section>
      ))}
    </div>
  );
}
