// deno-fmt-ignore-file The line breaks of the region belong to the page.
import { defineTask } from '@netscript/plugin-workers-core';

// #region sample
export const exportTask = defineTask('export-members')
  .runtime('python') //@runtime
  .entrypoint('./tasks/export_members.py') //@entry
  .timeout(120_000) //@limit
  .build();
// #endregion
