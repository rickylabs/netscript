import { Command } from '@cliffy/command';
import { z } from 'zod';
import { checkPg18Slo, describePg18Receipt } from '../application/scoring/pg18-slo.ts';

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
    .option('--analysis <file:string>', 'Completed PG18 analysis.json. Required for confirmation.')
    .option('--screening', 'Accept screening receipts only. Defaults to confirmation.')
    .action(async (options, ...paths) => {
      const receipts: string[] = [];
      try {
        for (const path of paths) receipts.push(await Deno.readTextFile(path));
        if (!options.screening && !options.analysis) {
          throw new Error('Confirmation requires --analysis');
        }
        const analysis = options.analysis
          ? JSON.parse(await Deno.readTextFile(options.analysis))
          : undefined;
        const result = await checkPg18Slo(receipts, options, analysis);
        console.log(JSON.stringify(result, null, 2));
        if (!result.passed) Deno.exitCode = 1;
      } catch (error) {
        const diagnostic = error instanceof z.ZodError
          ? error.issues.slice(0, 8).map((i) => i.path.join('.') + ' ' + i.code).join(', ')
          : error instanceof SyntaxError
          ? 'Unreadable JSON'
          : error instanceof Error
          ? error.message
          : 'Unreadable inputs';
        console.error(
          JSON.stringify(
            {
              error: 'Invalid PG18 evidence',
              diagnostic,
              receipts: receipts.map(describePg18Receipt),
            },
            null,
            2,
          ),
        );
        Deno.exitCode = 2;
      }
    });
}
