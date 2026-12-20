import type { VNode } from 'preact';
import type { TypeCard } from '../../content/code/model.ts';
import { Tokens } from './block.tsx';

/** The content of a type card. `client/code.ts` shows it beside the name or in a sheet. */
export function TypeCardTemplate({ card }: { card: TypeCard }): VNode {
  const { id, name, signature, docs, source, href, definition, more } = card;
  return (
    <template data-card={id} data-name={name}>
      <pre><code>{signature.map((tokens, index) => (
        <span
          key={index}
          class='code-signature'
          style={`--indent:${/^ */.exec(tokens[0]?.[0] ?? '')![0].length}`}
        >
          <Tokens tokens={tokens} />
          {'\n'}
        </span>
      ))}</code></pre>
      {docs && (
        <p>
          {docs.split('`').map((text, index) => index % 2 ? <code key={index}>{text}</code> : text)}
        </p>
      )}
      <div>
        {definition !== undefined
          ? <button type='button' data-definition={definition}>{source}</button>
          : href
          ? <a href={href}>{source}</a>
          : <span>{source}</span>}
        {more && <button type='button' data-more>Full type</button>}
      </div>
    </template>
  );
}
