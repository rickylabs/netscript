/** What is included: a comparison with ten other frameworks, and the list of all parts. */
import type { JSX } from 'preact';
import source from '../data/comparison.json' with { type: 'json' };
import {
  type Comparison,
  type Feature,
  FIRST_ANSWER,
  KEY,
  type Level,
  levelOf,
  longOrigin,
  PARTS,
  type RivalAnswer,
  shortOrigin,
} from '../data/included.ts';
import { pageUrl } from '../links.ts';
import { ChapterHead, Inline, Onward, PickList, Shell } from '../parts.tsx';

const { frameworks, features } = source as Comparison;
const firstFeature = features.find(({ name }) => name === FIRST_ANSWER.feature)!;
const firstRival = frameworks.indexOf(FIRST_ANSWER.framework);
const areas = [...new Set(features.map(({ area }) => area))];

export function Included(): JSX.Element {
  return (
    <section class='band band--soft' id='parts'>
      <div class='sec wrap'>
        <ChapterHead title='What is included'>
          Together, these parts would cost a huge amount of work on top of another framework, not to
          mention the maintenance. Here we ship them for you. Where a part has a port, you can plug
          in your own.
        </ChapterHead>
        <Matrix />
        <PartList />
        <Onward href='/reference/'>And much more in the reference</Onward>
      </div>
    </section>
  );
}

function Mark({ level }: { level: Level }): JSX.Element {
  return <i class='level' data-level={level} />;
}

/** A wide screen shows every framework. A phone shows NetScript next to the picked one. */
function Matrix(): JSX.Element {
  return (
    <div class='fig matrix'>
      <div class='matrix__top'>
        <p id='matrix-title'>
          {features.length} features that larger systems need, in {frameworks.length + 1}{' '}
          frameworks. We read the documentation of each one in December 2026.
        </p>
        <p class='matrix__key'>
          {KEY.map(([level, text]) => (
            <span key={level}>
              <Mark level={level} />
              {text}
            </span>
          ))}
        </p>
      </div>
      <PickList
        label='Compare NetScript with'
        choices={frameworks}
        picked={FIRST_ANSWER.framework}
      />
      <p class='matrix__tap'>Tap a row to read both answers.</p>
      <table aria-labelledby='matrix-title'>
        <thead>
          <tr>
            <th scope='col'>
              <span class='sr'>Area</span>
            </th>
            <th scope='col'>
              <span class='sr'>Feature</span>
            </th>
            <th scope='col' data-us=''>NetScript</th>
            {frameworks.map((name, index) => (
              <th key={name} scope='col' data-rival={index === firstRival ? '' : undefined}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        {areas.map((area) => (
          <tbody key={area}>
            {features.filter((feature) => feature.area === area).map((feature, index, rows) => (
              <tr key={feature.name} data-page={pageUrl(feature.page)}>
                {index === 0 && <th scope='rowgroup' rowSpan={rows.length}>{area}</th>}
                <Row feature={feature} />
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <Answers feature={firstFeature} />
    </div>
  );
}

function Row({ feature }: { feature: Feature }): JSX.Element {
  return (
    <>
      <th scope='row'>
        <button type='button' class='matrix__feature' tabIndex={-1}>{feature.name}</button>
      </th>
      <td data-us=''>
        <span class='matrix__cell'>
          <Mark level={levelOf(feature)} />
          <span class='matrix__word'>{shortOrigin(feature)}</span>
        </span>
      </td>
      {feature.rivals.map((answer, index) => (
        <td key={frameworks[index]} data-rival={index === firstRival ? '' : undefined}>
          <button
            type='button'
            class='matrix__cell'
            tabIndex={-1}
            aria-label={`${frameworks[index]}, ${feature.name}: ${longOrigin(answer)}`}
          >
            <Mark level={levelOf(answer)} />
            <span class='matrix__word'>{shortOrigin(answer)}</span>
          </button>
        </td>
      ))}
    </>
  );
}

/** What both frameworks have. The script fills it for another feature. */
function Answers({ feature }: { feature: Feature }): JSX.Element {
  const rival: RivalAnswer = feature.rivals[firstRival];
  return (
    <div class='matrix__answers' aria-live='polite'>
      <p class='matrix__question'>
        <b>{feature.name}</b>
        <span>{feature.question}</span>
      </p>
      <div class='matrix__answer'>
        <b>
          <Mark level='full' />NetScript
        </b>
        <p>{feature.answer}</p>
        <a class='link' href={pageUrl(feature.page)}>Read the docs</a>
      </div>
      <div class='matrix__answer'>
        <b>
          <Mark level={levelOf(rival)} />
          {FIRST_ANSWER.framework}
          <span>{longOrigin(rival)}</span>
        </b>
        <p>{rival.gives}</p>
        <p class='matrix__leaves'>{rival.leaves}</p>
        <a class='link' href={rival.source}>Source</a>
      </div>
    </div>
  );
}

function PartList(): JSX.Element {
  return (
    <table class='parts'>
      <caption class='sr'>The parts of NetScript</caption>
      <thead>
        <tr>
          <th scope='col'>Part</th>
          <th scope='col'>Comes with</th>
          <th scope='col'>You start with</th>
          <th scope='col'>Port</th>
        </tr>
      </thead>
      <tbody>
        {PARTS.map(({ name, page, brings, start, port }) => (
          <tr key={name}>
            <th scope='row'>
              <a href={pageUrl(page)}>{name}</a>
            </th>
            <td>{brings}</td>
            <td>
              <code>
                {start.startsWith('netscript') ? <Shell>{start}</Shell> : <Inline>{start}</Inline>}
              </code>
            </td>
            <td>
              {port && (
                <code>
                  <i class='c-type'>{port}</i>
                </code>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
