/** The four levels of the architecture. One service, written on each of them. */
import type { JSX } from 'preact';
import { detailOn, FEATURES, type Level, LEVELS } from '../data/levels.ts';
import { ChapterHead, Code, Docs, Kept } from '../parts.tsx';

const sampleOf = ({ level }: Level) => `level-${level}.ts`;

export function Levels(): JSX.Element {
  return (
    <section class='sec wrap' id='levels'>
      <ChapterHead title='Architecture'>
        NetScript is built on 4 levels, from 3 down to 0. This is the <Kept>non-negotiable</Kept>
        {' '}
        approach we took: the software you build should not be limited to what we ship built in. You
        get{' '}
        <Docs to='/services-sdk/services/#two-ways-to-construct-a-service' words>
          the right patterns
        </Docs>{' '}
        to extend it freely.
      </ChapterHead>
      <div class='fig levels'>
        <div class='levels__tabs' role='tablist' aria-label='Level' aria-orientation='vertical'>
          {LEVELS.map(({ level, name, text }, index) => (
            <button
              key={level}
              type='button'
              role='tab'
              id={`level-${level}`}
              value={level}
              aria-selected={index === 0}
              aria-controls='level-panel'
              tabIndex={index === 0 ? 0 : -1}
              style={{ order: `${index * 2}` }}
            >
              <b>{level}</b>
              <span>
                <strong>{name}</strong>
                <small>{text}</small>
              </span>
            </button>
          ))}
        </div>
        <div
          class='levels__panel'
          id='level-panel'
          role='tabpanel'
          aria-labelledby={`level-${LEVELS[0].level}`}
          style={{ order: '1' }}
        >
          <div class='levels__code'>
            {LEVELS.map((level, index) => (
              <div key={level.level} data-level={level.level} hidden={index > 0}>
                <Code
                  sample={sampleOf(level)}
                  notes={(line) => {
                    const feature = FEATURES.find((item) =>
                      item.line === line
                    );
                    return feature && (
                      <>
                        <b>{feature.title}</b>
                        <code>{detailOn(feature, level.level)}</code>
                      </>
                    );
                  }}
                />
              </div>
            ))}
            <p class='levels__text compact' aria-live='polite'>{LEVELS[0].description}</p>
          </div>
          <ul class='levels__features' aria-label='What the service has'>
            {FEATURES.map((feature) => (
              <li key={feature.line} data-to={feature.line}>
                <b>{feature.title}</b>
                <code>{detailOn(feature, LEVELS[0].level)}</code>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
