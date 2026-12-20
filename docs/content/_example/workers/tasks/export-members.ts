import { defineTask, type TaskDefinition } from '@netscript/plugin-workers-core';

export const exportMembers: TaskDefinition<'export-members'> = defineTask('export-members')
  .runtime('python')
  .entrypoint('./tasks/export_members.py')
  .timeout(30_000)
  .retry(3)
  .build();
