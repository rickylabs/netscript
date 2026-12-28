import { type Hit, rank } from '../client/rank.ts';
import { SUGGESTIONS } from '../content/hub-model.ts';
// Original queries and expected page patterns from the December UX study.
// An Aspire upgrade is not a NetScript upgrade.
import study from './search-study.json' with { type: 'json' };

export function checkStudy(index: Hit[]): void {
  for (const [cases, limit, required] of [[study.symbols, 1, 15], [study.tasks, 3, 27]] as const) {
    const misses = cases.filter(([query, path]) => {
      const pages = rank(index, query);
      if (limit === 1 && (pages[0]?.kind !== 'Symbol' || pages[0].name !== query)) return true;
      return !pages.slice(0, limit).some((hit) => new RegExp(path).test(hit.url));
    });
    console.log(cases.length - misses.length + '/' + cases.length + ' top ' + limit, misses);
    if (cases.length - misses.length < required) {
      throw new Error('Search missed too many study queries');
    }
  }
}

/** The name of a package and the page that its search has to show before every other package. */
const PACKAGES = [
  ['saga', '@netscript/plugin-sagas-core'],
  ['sagas', '@netscript/plugin-sagas'],
  ['drizzle', '@netscript/database-drizzle'],
] as const;

/** The searches that the documentation hub offers have a result, and a package stands first. */
export function checkHub(index: readonly Hit[]): void {
  for (const query of SUGGESTIONS) {
    if (!rank(index, query).length) throw new Error(`The suggested search "${query}" is empty`);
  }
  for (const [query, wanted] of PACKAGES) {
    const found = rank(index, query).find(({ kind, url }) =>
      kind === 'Title' && /\/reference\/[^/]+\/$/.test(url)
    );
    if (found?.name !== wanted) {
      throw new Error(`"${query}" finds ${found?.name ?? 'nothing'} instead of ${wanted}`);
    }
  }
}
