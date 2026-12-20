/** The parts of a text with a fixed form. `content/parts.ts` reads them from the Markdown. */
import { Icon } from '@netscript/fresh-ui/primitives';
import { Alert } from '@registry/components/ui/alert.tsx';
import { Card } from '@registry/components/ui/card.tsx';
import type { PhrasingContent } from 'mdast';
import type { VNode } from 'preact';
import type { Callout, Fact, Recovery, RelatedPage } from '../content/parts.ts';
import { Inline, Markdown } from './markdown.tsx';

export function CalloutBox({ callout }: { callout: Callout }): VNode {
  return (
    <Alert
      class='docs-callout'
      role='note'
      variant='warning'
      icon={<Icon name='warning' size={20} />}
      title={<Inline nodes={callout.title} />}
      description={<Markdown nodes={callout.text} />}
    />
  );
}

export interface RecoveriesProps {
  readonly recoveries: readonly Recovery[];
  /** False below a heading, which already says what the list has. */
  readonly label: boolean;
}

/** Error messages that open to their cause and fix. The first one is open as an example. */
export function Recoveries({ recoveries, label }: RecoveriesProps): VNode {
  return (
    <div class='docs-recoveries'>
      {label && <p>{recoveries.length > 1 ? 'Errors' : 'Error'}</p>}
      {recoveries.map(({ kind, message, cause, fix }, index) => (
        <details key={index} open={index === 0} data-kind={kind}>
          <summary>
            <Icon name={kind === 'symptom' ? 'danger' : 'error'} size={18} />
            <span>
              <Inline nodes={message} />
            </span>
            <Icon name='chevron-down' size={18} />
          </summary>
          <dl>
            <Field name='Cause' text={cause} />
            <Field name='Fix' text={fix} />
          </dl>
        </details>
      ))}
    </div>
  );
}

function Field({ name, text }: { name: string; text: readonly PhrasingContent[] }): VNode {
  return (
    <div>
      <dt>{name}</dt>
      <dd>
        <Inline nodes={text} />
      </dd>
    </div>
  );
}

/** Cards to the pages that a reader needs next. */
export function RelatedPages({ pages }: { pages: readonly RelatedPage[] }): VNode {
  return (
    <nav class='docs-related' aria-label='Related pages'>
      {pages.map(({ kind, title, url }) => (
        <Card key={url} interactive>
          <a href={url}>
            <span>{kind}</span> {title}
          </a>
          <Icon name='arrow-right' size={20} />
        </Card>
      ))}
    </nav>
  );
}

/** Values that the reader compares, such as the limits of a job. */
export function FactStrip({ facts }: { facts: readonly Fact[] }): VNode {
  return (
    <dl>
      {facts.map(({ name, value, detail }) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>
            <strong>{value}</strong>
            {detail}
          </dd>
        </div>
      ))}
    </dl>
  );
}
