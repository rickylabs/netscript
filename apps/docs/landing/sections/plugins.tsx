/** Plugins: what each of them brings into an app, and how the definition of one looks. */
import type { JSX } from 'preact';
import { checkServiceName, DEFINITION, LAYERS, PLUGINS, SERVICE_NAMES } from '../data/plugins.ts';
import { ChapterHead, Code, Command, CommandTable, Docs, PartHead, Words } from '../parts.tsx';

export function Plugins(): JSX.Element {
  return (
    <section class='band band--soft' id='plugins'>
      <div class='sec wrap'>
        <ChapterHead title='Plugins'>
          The jobs, the live data, the sign-in and the AI on this page are{' '}
          <Docs to='/explanation/plugin-system/#a-plugin-is-a-thin-layer-over-a-core-package'>
            plugins
          </Docs>. Yours can do everything they do. One package brings an API, workers, tables and
          pages, and plugs into any NetScript app.
        </ChapterHead>
        <PluginMap />
        <PartHead title='The definition of a plugin'>
          NetScript writes{' '}
          <Docs to='/explanation/plugin-system/#generated-registries'>the wiring</Docs>{' '}
          from it, in every app that installs the plugin. Publish it on JSR for everybody, or keep
          it inside your company. One team builds billing, and every app gets it with one command.
        </PartHead>
        <div class='fig definition src'>
          <p class='file'>
            <code>plugins/billing/mod.ts</code>
          </p>
          <Code sample='plugin.ts' beside={(key) => DEFINITION[key]} />
        </div>
        <NameTest />
        <CommandTable
          caption='Commands for plugins'
          rows={[
            [
              'netscript plugin new billing',
              'Creates two packages: your logic, and a thin one that connects it to NetScript.',
            ],
            [
              'netscript plugin install @acme/plugin-billing',
              'Adds it to an app: its processes, its tables, its settings and its first files. It asks you before it runs code from somebody else.',
            ],
            [
              'netscript plugin doctor',
              "Compares every plugin with the app and shows what doesn't match.",
            ],
          ]}
        />
      </div>
    </section>
  );
}

function PluginMap(): JSX.Element {
  const [first] = PLUGINS;
  return (
    <div class='fig plugin-map'>
      <Words
        label='Plugin'
        choices={PLUGINS.map(({ label }, index) => ({ value: `${index}`, label }))}
      />
      <div class='plugin-map__shape'>
        <i class='plugin-map__app' />
        <i class='plugin-map__plugin' />
        <dl>
          {LAYERS.map((layer) => {
            const parts = first.parts[layer];
            return (
              <div key={layer} data-on={parts ? '' : undefined}>
                <dt>{layer}</dt>
                <dd>{parts?.map((part) => <span key={part}>{part}</span>)}</dd>
              </div>
            );
          })}
        </dl>
        <div class='plugin-map__name' aria-live='polite'>
          <b>{first.name ?? first.label}</b>
          <code data-package=''>{first.package}</code>
          <Command>{first.command}</Command>
        </div>
      </div>
    </div>
  );
}

function NameTest(): JSX.Element {
  const [first] = SERVICE_NAMES;
  const { text, error } = checkServiceName(first);
  return (
    <div class='fig name-test' data-taken={error ? '' : undefined}>
      <label for='service-name'>Another plugin brings a service with the name</label>
      <div class='name-test__field'>
        <input
          id='service-name'
          type='text'
          value={first}
          autocomplete='off'
          autocapitalize='off'
          spellcheck={false}
          enterkeyhint='done'
        />
      </div>
      <Words
        small
        label='Examples'
        choices={SERVICE_NAMES.map((name) => ({ value: name, label: name }))}
      />
      <div class='name-test__answer' aria-live='polite'>
        <p>{text}</p>
        <code>{error}</code>
      </div>
    </div>
  );
}
