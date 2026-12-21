import { defineTask } from '@netscript/plugin-workers-core';
import { MultiRuntimeTaskExecutor } from '@netscript/plugin-workers-core/executor';

const task = defineTask('load-rates')
  .runtime('deno')
  .entrypoint('./workers/tasks/load-rates.ts')
  .permissions({ read: true })
  .build();

const result = await new MultiRuntimeTaskExecutor().execute(task);
console.log(result.success, result.exitCode);
console.log(result.stderr ?? result.error);
