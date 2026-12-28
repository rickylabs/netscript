/** The view of an MCP server: the desks of one floor. */
import type { JSX } from 'preact';

const ROWS = ['A', 'B', 'C', 'D'];
const PLACES = [1, 2, 3, 4, 5];
const FREE = ['A3', 'B5', 'C2', 'C5', 'D1', 'D4'];
const OWN = 'B4';

export function Floor(): JSX.Element {
  return (
    <div class='floor'>
      <p class='floor__place'>
        <b>Floor 2</b>
        <span data-place=''>Jonas, desk {OWN}</span>
      </p>
      <div class='floor__plan'>
        {ROWS.map((row) => (
          <div key={row} class='floor__row'>
            {PLACES.map((place) => <Desk key={place} desk={`${row}${place}`} />)}
          </div>
        ))}
      </div>
      <p class='floor__hint'>Pick a free desk to move Jonas.</p>
    </div>
  );
}

function Desk({ desk }: { desk: string }): JSX.Element {
  const own = desk === OWN;
  const free = FREE.includes(desk);
  return (
    <button
      type='button'
      value={desk}
      disabled={!own && !free}
      aria-pressed={own ? 'true' : 'false'}
      aria-label={`Desk ${desk}, ${own ? 'Jonas' : free ? 'free' : 'taken'}`}
    >
      {desk}
    </button>
  );
}
