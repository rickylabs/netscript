import { render } from 'npm:preact-render-to-string@^6.8.3';
import { Foundations } from './gap-foundations-fixture.tsx';

/** Server markup for `?fixture=foundations&ssr=1`; only `[data-island]` roots hydrate in the browser. */
await Deno.writeTextFile('test-results/foundations-ssr.html', render(<Foundations />));
