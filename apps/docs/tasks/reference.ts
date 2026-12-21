import { reportPackages, writeReport } from '../reference/report.ts';
import { readRecords } from './app.ts';

const [argument] = Deno.args;
if (argument === '--help' || argument === '-h') {
  console.log(
    'deno task reference                          Count the names without a description\n' +
      'deno task reference --list <package>         List these names with their files\n' +
      'deno task reference @netscript/sdk/client    Print the page of a module\n' +
      'deno task reference "netscript service add"  Print the page of a command',
  );
  Deno.exit(0);
}
const reference = await readRecords();
const reports = reportPackages(reference.modules);
if (!argument) {
  console.log(writeReport(reports));
} else if (argument === '--list') {
  const report = reports.find(({ package: name }) => name === Deno.args[1]);
  if (!report) fail(`"${Deno.args[1] ?? ''}" is no published package.`);
  console.log(report.withoutDescription.join('\n'));
} else {
  const record = reference.modules.find((m) => m.specifier === argument) ??
    reference.commands.find((c) => c.command === argument);
  if (!record) fail('Unknown module or command ' + argument);
  console.log(JSON.stringify(record, null, 2));
}

function fail(message: string): never {
  console.error(`${message} Run "deno task reference --help" for the forms.`);
  Deno.exit(1);
}
