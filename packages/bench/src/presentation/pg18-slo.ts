import { Command } from '@cliffy/command';
import { checkPg18Slo } from '../application/scoring/pg18-slo.ts';

/** Read existing trial files only. The external PG18 harness owns load generation. */
export function createPg18SloCommand() {
  return new Command()
    .description('Gate repeated PG18 Batteries trials on capacity, throughput and equal-load p99.')
    .arguments('<...receipts:string>')
    .option('--blocks <n:integer>', 'Expected consecutive blocks starting at 1.', {
      required: true,
    })
    .option('--min-capacity <rps:number>', 'Minimum passing open-loop rate.', { required: true })
    .option('--min-throughput <rps:number>', 'Minimum throughput at 64 connections.', {
      required: true,
    })
    .option('--max-p99 <ms:number>', 'Maximum p99 at 200 requests per second.', { required: true })
    .option('--screening', 'Accept screening receipts only. Defaults to confirmation.')
    .action(async (options, ...paths) => {
      const receipts: unknown[] = [];
      for (const path of paths) receipts.push(JSON.parse(await Deno.readTextFile(path)));
      const result = checkPg18Slo(receipts, options);
      console.log(JSON.stringify(result, null, 2));
      if (!result.passed) Deno.exitCode = 1;
    });
}
