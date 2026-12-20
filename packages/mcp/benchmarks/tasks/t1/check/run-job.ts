// Runs a job once, as one worker process does. The exit code is 0 when the run succeeds.
import { InProcessJobRunner } from '@netscript/plugin-workers-core/runtime';
import { jobDefinitions, registry } from './.netscript/generated/plugin-workers/job-registry.ts';

const [id = '', payload = ''] = Deno.args;
if (!jobDefinitions.has(id)) {
  console.error(`The job "${id}" is not registered.`);
  Deno.exit(3);
}
try {
  const result = await new InProcessJobRunner({ registry })
    .dispatch({ id }, { id: crypto.randomUUID(), payload: JSON.parse(payload) });
  if (!result.success) console.error(result);
  Deno.exit(result.success ? 0 : 1);
} catch (error) {
  console.error(error);
  Deno.exit(1);
}
