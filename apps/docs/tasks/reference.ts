/**
 * Shows the reference that a build writes.
 *
 * Without an argument it counts the names without a description for each package. With the name of a
 * module or a command it prints that page.
 */
import { writeCopy } from '../content/copies.ts';
import { referencePages } from '../reference/pages.ts';
import { reportPackages, writeReport } from '../reference/report.ts';
import { readRecords } from './agent-files.ts';
import { writeSite } from './app.ts';
import { sourceAddress } from './options.ts';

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
  const site = await writeSite();
  const page = referencePages(reference, {
    baseUrl: site.baseUrl,
    sourceUrl: sourceAddress(site.version),
    pages: site.pages,
  }).find(({ frontMatter: { title } }) => title === argument);
  if (!page) fail(`"${argument}" is no module and no command.`);
  console.log(writeCopy(page, site.baseUrl));
}

function fail(message: string): never {
  console.error(`${message} Run "deno task reference --help" for the forms.`);
  Deno.exit(1);
}
