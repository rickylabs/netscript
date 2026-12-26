/** Agents: a chat with an approval, views that a model writes, and the parts of an agent. */
import type { JSX } from 'preact';
import { highlight } from '../../content/code/highlight.ts';
import { site } from '../../site.ts';
import { AGENT_PARTS, ANSWERS, ROLES, SEARCHES, TOOL_FACTS, VIEWS, WAYS } from '../data/agents.ts';
import { LineIcon, SearchIcon, ToolIcon } from '../icons.tsx';
import { assetUrl } from '../links.ts';
import {
  ChapterHead,
  CodeFacts,
  Command,
  Docs,
  Inline,
  PartHead,
  PlainCode,
  Words,
} from '../parts.tsx';
import { pieceClass } from '../syntax.ts';

export function Agents(): JSX.Element {
  return (
    <section class='sec wrap' id='agents'>
      <ChapterHead title='AI agents'>
        A <Docs to='/ai/engine/#tools'>tool</Docs>{' '}
        is a typed function that calls your API with the session of the user. The agent has the
        permissions of that user and no others.{' '}
        <Docs to='/ai/durable-chat/'>Chat</Docs>, approvals, views and{' '}
        <Docs to='/ai/mcp/'>MCP</Docs> come with the framework.
      </ChapterHead>
      <Chat />
      <CodeFacts path='ai/assistant.ts' sample='tool.ts' facts={TOOL_FACTS} />
      <PartHead title='Views made of your components'>
        The model writes a few lines of <Docs to='/ai/a2ui/'>A2UI</Docs>{' '}
        and can only use the components you allow. They are your components, in your theme. An MCP
        server can bring{' '}
        <Docs to='/ai/mcp/#mcp-apps-protocol-and-security-netscriptaimcp-apps'>
          a view of its own
        </Docs>, which runs in a sandbox.
      </PartHead>
      <Views />
      <AgentMap />
      <PartHead id='coding' title='NetScript for your coding agent'>
        NetScript has an MCP server with{' '}
        <Docs to='/ai/agent-tooling/#what-the-server-exposes'>
          {site.landing.counts.tools} tools
        </Docs>. Your agent finds the right export, reads the docs of your version, runs commands
        and follows the traces of the running app.{' '}
        <Docs to='/ai/agent-tooling/#install-into-a-project'>
          <code>netscript agent init</code>
        </Docs>{' '}
        connects Claude Code, VS Code, Zed or OpenCode.
      </PartHead>
      <Finder />
    </section>
  );
}

function Chat(): JSX.Element {
  const { badge, result, text, status, agent } = ANSWERS.admin;
  return (
    <div class='fig chat'>
      <Words label='Role of the user' choices={ROLES} />
      <div class='chat__talk' aria-live='polite'>
        <div class='chat__turn'>
          <p class='chat__who'>
            <i aria-hidden='true'>MR</i>
            <b>Maya Rossi</b>
            <span data-role=''>admin</span>
          </p>
          <p class='chat__text'>Invite jonas@example.com to the team.</p>
        </div>
        <div class='chat__turn'>
          <p class='chat__who'>
            <i class='bot' aria-hidden='true'>AS</i>
            <b>Assistant</b>
          </p>
          <div class='call'>
            <p class='call__top'>
              <ToolIcon />
              <code class={pieceClass('function')}>invite_member</code>
              <span class='badge' data-tone='waiting'>{badge}</span>
            </p>
            <dl class='mono'>
              <div>
                <dt>args</dt>
                <dd>
                  <Inline>{'{ email: "jonas@example.com" }'}</Inline>
                </dd>
              </div>
              <div>
                <dt>result</dt>
                <dd data-result=''>
                  <Inline>{result}</Inline>
                </dd>
              </div>
            </dl>
            <div class='call__ask'>
              <p>
                <b>Run this call?</b>
              </p>
              <div>
                <button type='button' class='btn btn--s' value='no'>Reject</button>
                <button type='button' class='btn btn--s btn--ink' value='yes'>Approve</button>
              </div>
            </div>
          </div>
          <p class='chat__text' data-answer=''>{text}</p>
        </div>
      </div>
      <div class='chat__ways'>
        <p>
          Every caller meets the same rules.
          <span data-asks=''>The agent also asks you first.</span>
        </p>
        <dl>
          {WAYS.map(([name, call], index) => {
            const waits = index === WAYS.length - 1;
            return (
              <div key={name} style={{ '--i': `${index}` }}>
                <dt>
                  {name}
                  <code>
                    <Inline>{call}</Inline>
                  </code>
                </dt>
                <dd class='num' data-waits={waits ? '' : undefined}>{waits ? agent : status}</dd>
              </div>
            );
          })}
        </dl>
      </div>
    </div>
  );
}

function Views(): JSX.Element {
  const [first] = VIEWS;
  const { views } = site.landing;
  return (
    <div class='fig views'>
      <Words label='Kind of view' choices={VIEWS} />
      <p class='chat__text'>{first.question}</p>
      <div class='views__panel'>
        <div class='src'>
          <p class='file'>
            <span data-author=''>{first.author}</span>
            <span class='num' data-source=''>{views[first.value].size} characters</span>
          </p>
          <div class='views__code'>
            {VIEWS.map(({ value }) => (
              <PlainCode
                key={value}
                view={value}
                lines={views[value].lines}
                shown={value === first.value}
              />
            ))}
          </div>
          <p class='views__event' aria-live='polite'>{first.hint}</p>
        </div>
        <div class='views__frame raised'>
          <iframe
            title='The view that the model wrote'
            data-src={assetUrl('landing-files/views.html')}
          />
        </div>
      </div>
      <div class='views__again'>
        <p>
          The reply is a stored stream. After a reload, every open tab resumes it where it stopped.
        </p>
        <button type='button' class='btn btn--s'>
          <LineIcon name='reload' />Reload during a reply
        </button>
      </div>
    </div>
  );
}

/** The browser colours a command. TypeScript gets its colours here, and a path has none. */
function piecesOf(code: string): string | undefined {
  if (code.startsWith('netscript ')) return undefined;
  return JSON.stringify(code.includes("'") ? highlight(code, 'ts')[0] : [[code]]);
}

function AgentMap(): JSX.Element {
  const [first] = AGENT_PARTS;
  return (
    <div class='fig agent-map'>
      <div class='agent-map__field' role='group' aria-label='The parts of an agent'>
        <svg aria-hidden='true' />
        {AGENT_PARTS.map(({ id, name, code, outside }) => (
          <button
            key={id}
            type='button'
            value={id}
            class={outside ? 'infra' : 'own'}
            data-code={piecesOf(code)}
            aria-pressed={id === first.id}
          >
            {name.split(' ').flatMap((word, index) => index ? [<br key={word} />, word] : [word])}
          </button>
        ))}
      </div>
      <div class='agent-map__text'>
        <div aria-live='polite'>
          <h3 class='heading'>{first.name}</h3>
          <p>{first.text}</p>
        </div>
        <Command label='Copy'>{first.code}</Command>
      </div>
    </div>
  );
}

function Finder(): JSX.Element {
  const { functions } = site.landing.counts;
  return (
    <div class='fig finder'>
      <label class='finder__field'>
        <SearchIcon />
        <span class='sr'>Search the exports of NetScript</span>
        <input
          type='search'
          value={SEARCHES[0]}
          autocomplete='off'
          autocapitalize='off'
          spellcheck={false}
          enterkeyhint='search'
        />
      </label>
      <div class='finder__examples'>
        <p>
          Search what the agent searches:{' '}
          <span class='num'>{functions.toLocaleString('en')} functions</span>
        </p>
        <Words
          small
          label='Examples'
          choices={SEARCHES.map((text) => ({ value: text, label: text }))}
        />
      </div>
      <ol class='finder__list' aria-live='polite' />
    </div>
  );
}
