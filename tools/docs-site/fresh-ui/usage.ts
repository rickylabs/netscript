/** The code of a component example. The page shows the same function that the preview runs. */
import { join } from '@std/path';

/** The state that an example can read, and the text that shows a part of it is in use. */
const STATE: readonly (readonly [used: RegExp, code: string])[] = [
  [/=\{value\b|\bsetValue\(|\{setValue\}/, `const [value, setValue] = useState('standard');`],
  [/=\{open\b|\bsetOpen\(|\{setOpen\}/, 'const [open, setOpen] = useState(false);'],
  [/=\{notice\b|\breport\(/, `const [notice, report] = useState('');`],
  [/\bsetMine\b/, 'const [mine, setMine] = useState(true);'],
  [/\bsetStatus\b/, `const [status, setStatus] = useState('Paid');`],
];

/** The data of the notification examples. An entry can read the ones before it. */
const FIXTURES: Readonly<Record<string, string>> = {
  demoItem:
    `const demoItem = useMemo((): InboxNotificationItem => ({ id: 'notif-1', kind: 'review.requested', category: 'reviews', severity: 'warning', title: 'Review requested on PR #2896', body: 'The change is ready for sign-off.', createdAt: '2026-12-14T08:00:00Z', readAt: null, seenAt: null, archivedAt: null, snoozedUntil: null, actions: [{ id: 'approve', label: 'Approve', style: 'primary', state: 'idle' }] }), []);`,
  demoSource:
    `const demoSource = useMemo(() => createInMemoryInboxDataSource({ items: [demoItem], preferences: { schemaVersion: 1, version: 1, globalMuted: false, channels: { in_app: true, push: true }, categories: { reviews: { in_app: true, push: true }, billing: { in_app: true, push: false } }, updatedAt: '2026-12-14T08:00:00Z' } }), [demoItem]);`,
  demoInbox:
    'const demoInbox = useNotificationInbox({ dataSource: demoSource, initialPage: { items: [demoItem] } });',
  demoPrefs:
    `const demoPrefs = useNotificationPreferences({ dataSource: demoSource, mode: 'standalone' });`,
  demoPush:
    `const demoPush = usePushSubscription({ controller: { state: 'subscribed', devices: [{ bindingId: 'b-1', deviceId: 'dev-1', deviceLabel: 'Chrome on Linux', platform: 'web', isCurrentDevice: true, status: 'active', lastActiveAt: '2026-12-14T08:00:00Z' }], subscribe: () => Promise.resolve('subscribed' as const), revokeBinding: () => Promise.resolve(), disconnectThisBrowser: () => Promise.resolve(), sendTest: () => Promise.resolve({ ok: true, message: 'Test sent' }), refreshDevices: () => Promise.resolve([]) } });`,
};

/** The names that the state and the data need, by their module. */
const MODULES: Readonly<Record<string, readonly string[]>> = {
  'preact/hooks': ['useMemo', 'useState'],
  '@netscript/fresh-ui/interactive': [
    'createInMemoryInboxDataSource',
    'type InboxNotificationItem',
    'useNotificationInbox',
    'useNotificationPreferences',
    'usePushSubscription',
  ],
};

/** The data that an example names, with the data that this data is made of. */
function fixtures(example: string): string[] {
  let text = example;
  return Object.entries(FIXTURES).toReversed().flatMap(([name, code]) => {
    if (!new RegExp(`\\b${name}\\b`).test(text)) return [];
    text += code;
    return [code];
  }).toReversed();
}

/** Start a list of objects on a line of its own, so that `deno fmt` gives every object one. */
function openLists(code: string): string {
  return code.replace(/\[(?=\{)/g, (open, start: number) => {
    let depth = 0;
    for (let i = start; i < code.length; i++) {
      if ('[{('.includes(code[i])) depth++;
      if (']})'.includes(code[i]) && --depth === 0) return open;
      if (depth === 1 && code[i] === ',') return open + '\n';
    }
    return open;
  });
}

/** A module with one component around an example. `imports` bring the components it shows. */
export function exampleModule(example: string, imports: readonly string[]): string {
  const reports = /\breport\(/.test(example);
  const body = [
    ...STATE.filter(([used]) => used.test(example)).map(([, code]) => code),
    ...fixtures(example),
    // An example that shows the notice itself needs no second place for it.
    reports && !/=\{notice\b/.test(example)
      ? `return <>${example}<p role="status">{notice}</p></>;`
      : `return ${example};`,
  ].join('\n');
  const helpers = Object.entries(MODULES).flatMap(([module, names]) => {
    const used = names.filter((name) =>
      new RegExp(`\\b${name.replace('type ', '')}\\b`).test(body)
    );
    return used.length ? [`import { ${used.join(', ')} } from '${module}';`] : [];
  });
  return `${[...helpers, ...imports].join('\n')}\n\nexport function Example() {\n${
    openLists(body)
  }\n}\n`;
}

/** The types beside the props. The tables list what an interface adds, so its body is empty. */
export function typesModule(types: readonly string[]): string {
  const [interfaces, aliases] = [true, false].map((wanted) =>
    types.filter((type) => type.startsWith('interface ') === wanted)
  );
  if (interfaces.length) {
    interfaces.unshift('// Each interface adds props of its own, which are listed above.');
  }
  return [aliases, interfaces].map((group) => group.join('\n')).join('\n\n');
}

/** Characters of a line that a block of code shows without scrolling in the widest layout. */
const LINE_WIDTH = 76;

/** Format many files with one start of `deno fmt`. The keys are file names. */
export async function formatCode(
  files: Readonly<Record<string, string>>,
): Promise<Record<string, string>> {
  const dir = await Deno.makeTempDir({ prefix: 'fresh-ui-usage-' });
  try {
    await Promise.all(
      Object.entries(files).map(([name, code]) => Deno.writeTextFile(join(dir, name), code)),
    );
    const { success, stderr } = await new Deno.Command(Deno.execPath(), {
      args: ['fmt', '--no-config', '--quiet', '--single-quote', `--line-width=${LINE_WIDTH}`, dir],
      stdout: 'null',
      stderr: 'piped',
    }).output();
    if (!success) throw new Error(new TextDecoder().decode(stderr));
    return Object.fromEntries(
      await Promise.all(
        Object.keys(files).map(async (name) =>
          [name, (await Deno.readTextFile(join(dir, name))).trimEnd()] as const
        ),
      ),
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}
