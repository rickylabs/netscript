import type { VNode } from 'preact';
import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import {
  conditions,
  type Results,
  type Value,
  type Workload,
  workloadGroups,
} from '../content/benchmark-workloads.ts';

/** The section has the name that a link uses. When the file of the run has another, its heading has that one. */
function headingOf({ id, anchor }: Workload): string {
  const name = anchor.replace(/.*#/, '');
  return name === id ? `${id}-heading` : name;
}

function ValueCell({ text, range, mark }: Value): VNode {
  return (
    <td>
      {text}
      {range && <small>{range}</small>}
      {mark && (
        <i
          class='mark'
          aria-hidden='true'
          style={{ '--from': mark.from + '%', '--at': mark.at + '%', '--to': mark.to + '%' }}
        />
      )}
    </td>
  );
}

function ResultTable({ title, results: { columns, groups } }: {
  title: string;
  results: Results;
}): VNode {
  return (
    <div class='scroll' tabIndex={0} role='region' aria-label={title + ', results'}>
      <table aria-label={title}>
        <thead>
          <tr>{columns.map((name) => <th key={name} scope='col'>{name}</th>)}</tr>
        </thead>
        {groups.map(({ name, rows }) => (
          <tbody key={name}>
            {name && (
              <tr>
                <th scope='rowgroup' colSpan={columns.length}>{name}</th>
              </tr>
            )}
            {rows.map((row) => (
              <tr key={row.name + row.detail} data-tone={row.ours ? 1 : undefined}>
                <th scope='row'>
                  {row.name} <small>{row.detail}</small>
                </th>
                {row.values.map((value, i) => <ValueCell key={i} {...value} />)}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

/** Thirteen workloads next to the order API. The server renders them, so they add no script. */
export function EditionOneBenchmarks(): VNode {
  return (
    <section id='workloads' aria-labelledby='workloads-heading'>
      <div class='intro'>
        <h2 id='workloads-heading'>Application workloads</h2>
        <p>
          The application has two hardware threads of one physical core. Each value is the median of
          eight runs, and the lowest and the highest run are below it.
        </p>
      </div>
      <nav class='grid four' aria-label='Workloads'>
        {workloadGroups.map(({ name, workloads }) => (
          <div key={name}>
            <strong>{name}</strong>
            {workloads.map(({ id, title }) => <a key={id} href={`#${id}`}>{title}</a>)}
          </div>
        ))}
      </nav>
      {workloadGroups.flatMap(({ workloads }) => workloads).map((workload) => {
        const { id, title, note, figure, result, results, changes } = workload;
        const heading = headingOf(workload);
        return (
          <section key={id} id={id} class='workload' aria-labelledby={heading}>
            <div>
              <h3 id={heading}>{title}</h3>
              <p>
                <big>{figure}</big> {result}
              </p>
              <small>{note}</small>
            </div>
            {results && <ResultTable title={title} results={results} />}
            {changes && (
              <ol>
                {changes.map((change) => <li key={change}>{change}</li>)}
              </ol>
            )}
          </section>
        );
      })}
    </section>
  );
}

/** The conditions of the workloads and the file of the run. */
export function WorkloadMethod({ baseUrl }: { baseUrl: string }): VNode {
  const { host, scripts, desktopCpu, commit } = conditions;
  return (
    <div id='edition-1-method'>
      <h3>Application workloads</h3>
      <p>
        {host.cpu}. {host.pinning} {host.database}. {host.caches}.
      </p>
      <p>{scripts} KB values are gzipped.</p>
      <p>Desktop: {host.desktopEnvironment} {desktopCpu}</p>
      <p>
        Commit <code>{commit}</code>.{' '}
        <a href={resolveDocsUrl(baseUrl, '/benchmarks/edition-1.json')}>All values as JSON</a>
      </p>
    </div>
  );
}
