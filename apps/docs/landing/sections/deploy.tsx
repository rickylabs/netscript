/** Deployment: the same processes on ten targets. */
import type { JSX } from 'preact';
import {
  commandOf,
  DEPLOY_NOTES,
  describeMachines,
  FIRST_TARGET,
  type Target,
  TARGETS,
} from '../data/deploy.ts';
import { drawMachines } from '../client/deploy/machines.ts';
import { Cells, ChapterHead, Command, Docs, Drawn } from '../parts.tsx';

/** Width of the figure on a wide page and on a phone. */
const WIDTH = { wide: 746, phone: 351 } as const;

/** Every verb of the targets, in an order that suits each of them. */
const VERBS = [
  'plan',
  'up',
  'down',
  'build',
  'install',
  'uninstall',
  'start',
  'stop',
  'status',
  'logs',
];

export function Deploy(): JSX.Element {
  const target = TARGETS[FIRST_TARGET];
  return (
    <section class='sec wrap' id='deploy'>
      <ChapterHead title='Deployment'>
        You describe every process once.{' '}
        <Docs to='/explanation/aspire/#the-generated-apphost'>Aspire</Docs>{' '}
        starts them all on your laptop, and the same project runs{' '}
        <Docs to='/orchestration-runtime/how-to/deploy/#the-mental-model-three-layers'>
          on one server, in containers or on a cluster
        </Docs>. Your application code doesn't change.
      </ChapterHead>
      <div class='fig deploy'>
        <div class='deploy__targets' role='group' aria-label='Target'>
          {TARGETS.map(({ name }, index) => (
            <button
              key={name}
              type='button'
              value={index}
              aria-pressed={index === FIRST_TARGET}
            >
              {name}
            </button>
          ))}
        </div>
        <div class='deploy__target'>
          <p class='deploy__text' aria-live='polite'>{target.text}</p>
          <Machines target={target} />
          <Command>{commandOf(target)}</Command>
          <div class='deploy__verbs words words--s mono' role='group' aria-label='Commands'>
            {VERBS.map((verb) => (
              <button
                key={verb}
                type='button'
                value={verb}
                hidden={!target.verbs.includes(verb)}
                aria-pressed={verb === target.start}
              >
                {verb}
              </button>
            ))}
          </div>
        </div>
      </div>
      <Cells items={DEPLOY_NOTES} />
    </section>
  );
}

function Machines({ target }: { target: Target }): JSX.Element {
  const { machines } = target;
  return (
    <div class='machines' role='img' aria-label={describeMachines(target)}>
      <Drawn
        aria-hidden='true'
        width={WIDTH.wide}
        wide={drawMachines({ width: WIDTH.wide, machines })}
        phone={drawMachines({ width: WIDTH.phone, machines })}
      />
    </div>
  );
}
