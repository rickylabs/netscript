/** What a visitor takes home: one command, a prompt for an agent, or a file. */
import type { ComponentChildren, VNode } from 'preact';
import { Fragment } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { underWords } from '../../../../apps/docs/landing/client/choice-mark.ts';
import { DEFAULT_STYLE } from '../catalog.ts';
import { chooseUse, openWall, prepare } from './actions.ts';
import { Copy } from './copy.tsx';
import { NO_WAIT, type ThemeFacts } from './facts.ts';
import { useMark } from './figures.tsx';
import { Icon } from './icons.tsx';
import { codec, wall } from './load.ts';
import { facts, state, theme, type UseName } from './state.ts';

interface Use {
  readonly id: UseName;
  readonly title: string;
  readonly copy: string;
  /** The text has more than one line. */
  readonly isBlock?: true;
}

const USES: readonly Use[] = [
  { id: 'new', title: 'New app', copy: 'Copy the command' },
  { id: 'existing', title: 'Existing app', copy: 'Copy the command' },
  { id: 'agent', title: 'Coding agent', copy: 'Copy the prompt', isBlock: true },
  { id: 'json', title: 'JSON', copy: 'Copy the JSON', isBlock: true },
];

const skillOf = ({ id }: ThemeFacts): string => `.agents/skills/fresh-ui-theme-${id}/`;
const applyCommand = (code: string): string => `${facts.cli} ui:apply --preset ${code}`;

function textFor(use: UseName, code: string): string {
  const create = `${facts.cli} init my-app --from shop --yes --preset ${code}`;
  switch (use) {
    case 'new':
      return create;
    case 'existing':
      return applyCommand(code);
    case 'agent': {
      const guide = `apps/my-app-web/${skillOf(theme())}`;
      return `Create a NetScript app with this command:\n\n${create}\n\nBefore you change a page, ` +
        `read:\n- ${guide}DESIGN.md\n- ${guide}SKILL.md`;
    }
    case 'json':
      return codec.now?.themeJson(code).trimEnd() ?? '';
  }
}

/** An option stays on one line. */
const withOptions = (text: string): ComponentChildren =>
  text.split(/(--from shop|--[a-z][a-z-]*(?:=\d+)?)/).map((part, index) =>
    index % 2 ? <span key={index} class='kept'>{part}</span> : part
  );

/** A code breaks after a dot, and never inside of a setting. Its start stays beside `--preset`. */
function CodeOfTheme({ code, option }: { code: string; option: string }): VNode {
  const [theme, ...settings] = code.split(/(?<=\.)/);
  return (
    <>
      <span class='kept'>
        {option}
        <mark key={theme}>{theme}</mark>
      </span>
      <mark key={code}>
        {settings.map((part) => (
          <Fragment key={part}>
            <wbr />
            <span class='kept'>{part}</span>
          </Fragment>
        ))}
      </mark>
    </>
  );
}

function CommandText({ text, code }: { text: string; code: string }): VNode {
  const host = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const field = host.current!;
    const sizes = new ResizeObserver(() =>
      field.toggleAttribute('data-more', field.scrollHeight > field.clientHeight + 4)
    );
    sizes.observe(field);
    return () => sizes.disconnect();
  }, [text]);
  const [start, after] = text.split(code);
  const [before, option = ''] = start.split(/(--preset )$/);
  return (
    <code tabIndex={0} ref={host}>
      {after === undefined ? text : (
        <>
          {withOptions(before)}
          <CodeOfTheme code={code} option={option} />
          {withOptions(after)}
        </>
      )}
    </code>
  );
}

type Fact = readonly [term: string, detail: ComponentChildren];

const Facts = ({ rows }: { rows: readonly Fact[] }): VNode => (
  <dl>
    {rows.map(([term, detail]) => (
      <div key={term}>
        <dt>
          <code>{withOptions(term)}</code>
        </dt>
        <dd>{detail}</dd>
      </div>
    ))}
  </dl>
);

const More = ({ title, children }: { title: string; children: ComponentChildren }): VNode => (
  <details class='more'>
    <summary>
      {title}
      <Icon name='down' size={18} />
    </summary>
    <div>{children}</div>
  </details>
);

const ReadCode = (): VNode => (
  <p class='take__read'>
    To get the code of an app, run <code>netscript ui:preset read</code>{' '}
    in the folder of its web app.
  </p>
);

const NewApp = (): VNode => (
  <>
    <p>
      You need Deno. The command creates <code>my-app</code> from the shop starter, with this theme.
    </p>
    <Facts
      rows={[
        ['--from shop', 'Leave it out for an app without the shop.'],
        ['--yes', 'Takes the default answer to every question.'],
        ['--preset', 'The theme and each setting that you changed.'],
        ...(facts.cli.includes(NO_WAIT)
          ? [[NO_WAIT, 'Deno also takes a version published today.'] as const]
          : []),
      ]}
    />
    <ReadCode />
  </>
);

function ExistingApp({ code }: { code: string }): VNode {
  const { id, style = DEFAULT_STYLE } = theme();
  return (
    <>
      <p>
        Run it in the folder of your web app. Your components and{' '}
        <code>tokens/semantic.tokens.json</code> stay as they are.
      </p>
      <Facts
        rows={[
          ['assets/tokens.css', 'Colors, sizes and fonts of the theme.'],
          [
            'lib/theme/settings.ts',
            'Icons and charts. In an older app, connect IconProvider and ChartProvider in routes/_app.tsx.',
          ],
          [skillOf(theme()), 'The design rules of the theme: DESIGN.md and SKILL.md.'],
        ]}
      />
      <More title='All files that it writes'>
        <Facts
          rows={[
            [
              'assets/',
              'tokens.css, styles.css, theme-bridge.css, tokens.json, fonts.json, theme-preset.json, guest-tokens.css and mcp-ui-styles.json. They come from the same theme.',
            ],
            ['lib/theme/settings.ts', 'The choice of icons and charts.'],
            ['tokens.config.json', `"preset": "${id}"`],
            ['components.json', `"style": "${style}"`],
            ['fresh-ui.lock.json', 'The state of each file, for later updates.'],
            [skillOf(theme()), 'DESIGN.md and SKILL.md.'],
          ]}
        />
      </More>
      <More title='Run it as a task'>
        <code class='take__block'>
          {`{\n  "tasks": {\n    "theme": "${applyCommand(code)}"\n  }\n}`}
        </code>
        <p>
          Put it into <code>deno.json</code>, then run <code>deno task theme</code>.
        </p>
      </More>
      <ReadCode />
    </>
  );
}

const Agent = (): VNode => (
  <>
    <p>
      An agent can also build a theme itself, with the MCP server of NetScript. It gets JSON, the
      theme code and a link that opens the theme on this page.
    </p>
    <Facts
      rows={[
        ['list_themes', `All ${facts.themes.length} themes as JSON.`],
        [
          'build_theme',
          'Takes a theme and settings. Rejects a value that does not exist.',
        ],
        ['netscript ui:preset list --schema', 'The JSON Schema of a theme.'],
        [
          'netscript ui:preset build theme.json --preview',
          'The link to this page for a JSON file.',
        ],
      ]}
    />
    <More title={`The names of all ${facts.themes.length} themes`}>
      <p class='ids'>
        {facts.themes.map(({ id }) => (
          <Fragment key={id}>
            <code>{id}</code>
            {' '}
          </Fragment>
        ))}
      </p>
    </More>
  </>
);

const Json = ({ code }: { code: string }): VNode => (
  <>
    <p>
      One file for the whole look. <code>ui:apply --preset theme.json</code>{' '}
      writes it into an app. The names and values have a JSON Schema.
    </p>
    <div class='take__buttons'>
      <button
        type='button'
        class='btn btn--s'
        onClick={() => codec.now?.downloadTheme(code)}
      >
        <Icon name='download' size={19} />Download JSON
      </button>
      <button
        type='button'
        class='btn btn--s'
        onPointerEnter={prepare(wall)}
        onClick={() => void openWall()}
      >
        <Icon name='file' size={19} />Open a theme
      </button>
    </div>
  </>
);

const DETAILS: Readonly<Record<UseName, (props: { code: string }) => VNode>> = {
  new: NewApp,
  existing: ExistingApp,
  agent: Agent,
  json: Json,
};

/** The link that opens this look again. */
function linkTo(code: string): string {
  const link = new URL(location.pathname, location.origin);
  link.searchParams.set('preset', code);
  return link.href;
}

const underUses = { height: 3.5, spot: underWords(3.5, 6) };

export function Take(): VNode {
  const { use, settled: { code } } = state;
  const host = useMark(underUses, use);
  return (
    <section class='take' id='take' aria-label='Use this theme'>
      <div class='take__words' ref={host} role='group' aria-label='Use the theme in'>
        {USES.map(({ id, title }) => (
          <button
            key={id}
            type='button'
            aria-pressed={use === id}
            onPointerEnter={id === 'json' ? prepare(codec) : undefined}
            onClick={() => void chooseUse(id)}
          >
            {title}
          </button>
        ))}
      </div>
      {USES.map(({ id, title, copy, isBlock }) => {
        const isShown = use === id;
        const Details = DETAILS[id];
        // Every place has its command in the page, so a search and an agent find all of them.
        const text = isShown || id !== 'json' ? textFor(id, code) : '';
        return (
          <div key={id} class='take__use' hidden={!isShown}>
            <h2 class='sr'>{title}</h2>
            <div class='take__field' data-block={isBlock}>
              <CommandText text={text} code={code} />
              <Copy strong label='Copy' name={copy} text={() => text} isShown={isBlock} />
            </div>
            <div class='take__more'>
              <Details code={code} />
            </div>
          </div>
        );
      })}
      <p class='take__share'>
        <Copy label='Copy theme code' text={() => code} />
        <Copy label='Copy link' name='Copy the link to this theme' text={() => linkTo(code)} />
      </p>
    </section>
  );
}
