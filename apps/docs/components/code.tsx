import type { Code } from 'mdast';
import { CodeBlock } from '@registry/components/ui/code-block.tsx';
import { Icon } from '@netscript/fresh-ui/primitives';
import type { VNode } from 'preact';

export interface CodeSampleProps {
  readonly node: Code;
  /** File or place of the code, such as "Terminal". */
  readonly name: string | undefined;
  /** The name for a screen reader, which no other block of the page has. */
  readonly label: string | undefined;
  /** What the command prints, in the same box. */
  readonly output?: Code;
}

/**
 * Code with its name and a copy button.
 *
 * The button has the markup of the registry. `CodeBlock` draws its own one only inside an island, so
 * `client/copy-code.ts` runs this one. The name is drawn here too, because `CodeBlock` has no slot
 * for an icon, and its name is the one that a screen reader gets.
 */
export function CodeSample({ node, name, label, output }: CodeSampleProps): VNode {
  const [, folder, file] = /^(.*\/)?(.*)$/.exec(name ?? '') ?? [];
  return (
    <div class='docs-code'>
      <CodeBlock
        code={node.value}
        filename={label}
        aria-label={label}
        lines={node.lang === 'bash' ? commandLines(node.value) : undefined}
        copy={false}
        footer={output !== undefined}
        footerContent={output && <OutputText label='Output' text={output.value} />}
      />
      {name && (
        <p class='docs-code__name' aria-hidden='true'>
          <Icon name={iconOf(name)} size={16} />
          <span>
            <span>{folder}</span>
            {file}
          </span>
        </p>
      )}
      <button
        type='button'
        class='ns-code__copy'
        aria-label='Copy code'
        title='Copy code'
        data-clipboard={node.value}
      >
        <Icon name='copy' size={20} />
        <Icon name='check' size={20} />
      </button>
      <span class='docs-code__answer' role='status' />
    </div>
  );
}

/** An answer without the command that led to it, such as the JSON of a response. */
export function Output({ node }: { node: Code }): VNode {
  return (
    <div class='docs-output'>
      <OutputText label={node.lang === 'json' ? 'Response' : 'Output'} text={node.value} />
    </div>
  );
}

/** Code inside a text, without a name. */
export function PlainCode({ node }: { node: Code }): VNode {
  return (
    // The keyboard can scroll a long line into view.
    <pre tabIndex={0}><code>{node.value}</code></pre>
  );
}

function OutputText({ label, text }: { label: string; text: string }): VNode {
  return (
    <>
      <p class='docs-output__label'>{label}</p>
      <pre><code>{text}</code></pre>
    </>
  );
}

/** A prompt shows where each command begins. It is no part of the text that the button copies. */
function commandLines(source: string) {
  const lines = source.split('\n');
  return lines.map((text, index) => {
    const continues = lines[index - 1]?.endsWith('\\');
    return {
      text,
      content: (
        <>
          <span class='docs-code__prompt'>{continues ? '' : '$'}</span>
          {text}
        </>
      ),
    };
  });
}

function iconOf(name: string) {
  if (name === 'Terminal') return 'terminal';
  return name === 'Signature' ? 'function' : 'file-code';
}
