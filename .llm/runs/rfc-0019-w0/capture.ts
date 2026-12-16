// One probe per invocation. Never overwrite a verified receipt or re-run Docker implicitly.
import { strict as assert } from 'node:assert';
import { commands } from './commands.ts';
import { checked, dir, run, sha } from './evidence.ts';
const id = Deno.args[0];
assert(Object.hasOwn(commands, id), 'Expected one of ' + Object.keys(commands));
const git = (...args: string[]) => checked('git', args);
const revision = git('rev-parse', 'HEAD');
assert.equal(git('status', '--porcelain', '--', dir + '/fixtures'), '');
git('diff', '--exit-code', 'HEAD', '--', dir + '/*.ts');
const time = new Date().toISOString();
const result = run('deno', commands[id]);
const record = JSON.stringify(
  {
    revision,
    tree: git('rev-parse', revision + '^{tree}'),
    time,
    deno: Deno.version.deno,
    ...result,
  },
  null,
  2,
) + '\n';
const hash = sha(record);
const path = dir + '/raw/' + hash + '.json';
Deno.mkdirSync(dir + '/raw', { recursive: true });
Deno.writeTextFileSync(path, record, { createNew: true });
console.log(JSON.stringify({ id, hash, exit: result.exit }));
Deno.exitCode = result.exit;
