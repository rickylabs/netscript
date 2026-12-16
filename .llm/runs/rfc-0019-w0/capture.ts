// One probe per invocation. Never overwrite a verified receipt or re-run Docker implicitly.
import { strict as assert } from 'node:assert';
import { commands } from './commands.ts';
import { clean, dependencies, git, inputs, tree, trusted } from './provenance.ts';
import { dir, run, sha } from './evidence.ts';
const id = Deno.args[0];
assert(Object.hasOwn(commands, id), 'Expected one of ' + Object.keys(commands));
const revision = clean(true);
trusted(revision, revision);
const originMain = git('rev-parse', 'origin/main');
const dependencyDigest = dependencies(id, inputs(revision));
const time = new Date().toISOString();
const result = run('deno', commands[id]);
assert.equal(clean(true), revision, 'HEAD moved during capture');
assert.equal(git('rev-parse', 'origin/main'), originMain);
assert.equal(dependencies(id, inputs(revision)), dependencyDigest);
const record = JSON.stringify(
  {
    revision,
    tree: tree(revision),
    originMain,
    dependencyDigest,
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
