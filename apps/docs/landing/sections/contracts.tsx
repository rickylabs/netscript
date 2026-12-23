/** What a contract checks before the code of a service runs. */
import type { JSX } from 'preact';
import { FIRST_REQUEST, REQUESTS, STEPS } from '../data/contracts.ts';
import { ChapterHead, Source, Words } from '../parts.tsx';

export function Contracts(): JSX.Element {
  const { status, code, text, input, answer } = REQUESTS[FIRST_REQUEST];
  return (
    <section class='band band--soft' id='contracts'>
      <div class='sec wrap'>
        <ChapterHead title='Contracts'>
          You write the contract first: route, access rule, input, errors and output. Routing,
          validation and error handling are abstracted away, and you only see your implementation
          code. It's ideal for a business that writes the specs before it ships the product.
        </ChapterHead>
        <div class='fig gate'>
          <Words
            label='Request'
            choices={REQUESTS.map(({ line, label }) => ({ value: line, label }))}
            current={FIRST_REQUEST}
          />
          <div class='gate__track'>
            <svg aria-hidden='true' />
            <svg aria-hidden='true' />
            <svg aria-hidden='true' />
            {STEPS.map((step) => <span key={step}>{step}</span>)}
          </div>
          <div class='gate__out' aria-live='polite'>
            <p class='gate__status num'>{status}</p>
            <div>
              <h3>{code}</h3>
              <p>{text}</p>
              <dl class='gate__wire mono'>
                <div>
                  <dt>Request</dt>
                  <dd>{input}</dd>
                </div>
                <div>
                  <dt>Response</dt>
                  <dd>{answer}</dd>
                </div>
              </dl>
            </div>
          </div>
        </div>
        <div class='fig pair gate__code'>
          <Source path='contracts/members.ts' sample='contract.ts' hint />
          <Source path='services/members/routers/invite.ts' sample='invite.ts' />
        </div>
        <p class='caption gate__next'>
          This handler writes a row and then starts a job.{' '}
          <a class='link' href='#commands'>
            A command writes the row and the message for the job in one transaction.
          </a>
        </p>
      </div>
    </section>
  );
}
