/** Background jobs, commands, and the other kinds of work that runs later. */
import type { JSX } from 'preact';
import { COMMAND_REQUESTS, JOB_FACTS, JOB_NEWS, RECORDS, WORK_KINDS } from '../data/jobs.ts';
import {
  ChapterHead,
  ChoiceTexts,
  CodeFacts,
  Docs,
  Inline,
  PartHead,
  Shell,
  Source,
  tabId,
  Tabs,
  Toggle,
} from '../parts.tsx';

export function Jobs(): JSX.Element {
  return (
    <section id='jobs'>
      <div class='band inked'>
        <div class='sec wrap'>
          <div class='turn'>
            <p class='turn__ask'>
              Okay, but now I need to build real software, like a background job or an AI chat.
            </p>
            <p class='turn__answer'>Hold my beer.</p>
          </div>
          <ChapterHead title='Background jobs'>
            Send the emails, write the report, call the slow API: all of it runs outside the
            request. A worker holds its job with a lease of 60 seconds and renews it while your code
            runs. If the worker dies, the lease ends and another one{' '}
            <Docs to='/background-processing/workers/#delivery-and-idempotency'>
              runs the job again
            </Docs>.
          </ChapterHead>
          <div class='fig timeline'>
            <svg role='img' aria-label='Timeline of a queue, two workers and an external API' />
            <div class='timeline__controls'>
              <button type='button' class='btn btn--ink btn--s' value='enqueue'>
                Enqueue a job
              </button>
              <button type='button' class='btn btn--s' value='workers'>Stop the worker</button>
              <button type='button' class='btn btn--s' value='api' aria-pressed='false'>
                Fail the API
              </button>
              <p aria-live='polite'>{JOB_NEWS.first}</p>
            </div>
          </div>
        </div>
      </div>
      <div class='wrap'>
        <CodeFacts path='workers/jobs/send-invitation.ts' sample='job.ts' facts={JOB_FACTS}>
          <code>
            <Shell>netscript plugin install workers</Shell>
          </code>{' '}
          adds jobs to a project.
        </CodeFacts>
        <Commands />
        <Kinds />
      </div>
    </section>
  );
}

function Commands(): JSX.Element {
  const [first] = COMMAND_REQUESTS;
  return (
    <>
      <PartHead id='commands' title='Commands'>
        The handler in Contracts can write its row and crash before it calls the job. A{' '}
        <Docs to='/services-sdk/commands/'>command</Docs>{' '}
        writes your row, a receipt, an audit record and an{' '}
        <Docs to='/services-sdk/command-relay/'>outbox message</Docs>{' '}
        in one PostgreSQL transaction. The message leaves after the commit. A second request with
        the same key gets the first response. With another input, that key is refused.
      </PartHead>
      <div class='fig facts' data-lines=''>
        <Source
          path='services/members/commands/invite-member.ts'
          sample='command.ts'
          steps={RECORDS.map(({ line }) => line)}
        />
        <div class='command'>
          <Toggle
            label='Request'
            choices={COMMAND_REQUESTS.map(({ label }, index) => ({ value: `${index}`, label }))}
          />
          <p class='command__key mono'>
            <span>Idempotency-Key:</span> 5f0c9e21
          </p>
          <div class='command__writes' aria-live='polite'>
            <svg aria-hidden='true' />
            <svg aria-hidden='true' />
            <svg aria-hidden='true' />
            <p class='command__edge mono'>
              <Inline>BEGIN</Inline>
            </p>
            <ol>
              {RECORDS.map(({ line, name, table }, index) => (
                <li key={line} data-to={line}>
                  <b class='no'>{index + 1}</b>
                  <strong>{name}</strong>
                  <code>{table}</code>
                  <span>{first.writes[index]}</span>
                </li>
              ))}
            </ol>
            <p class='command__edge mono'>
              <Inline>COMMIT</Inline>
            </p>
          </div>
          <p class='command__after'>{first.after}</p>
        </div>
      </div>
    </>
  );
}

function Kinds(): JSX.Element {
  const [first] = WORK_KINDS;
  const panel = 'work-kind';
  return (
    <>
      <PartHead title='Sagas, schedules, webhooks and tasks'>
        You write one definition. We ship the processes that store it, run it and retry it.
      </PartHead>
      <div class='kinds'>
        <Tabs label='Kind of background work' panel={panel} choices={WORK_KINDS} />
        <ChoiceTexts choices={WORK_KINDS} />
        <div id={panel} role='tabpanel' aria-labelledby={tabId(panel, first.value)}>
          {WORK_KINDS.map(({ value, path, sample, facts }) => (
            <CodeFacts
              key={value}
              path={path}
              sample={sample}
              facts={facts}
              hidden={value !== first.value}
            />
          ))}
        </div>
      </div>
    </>
  );
}
