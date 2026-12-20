import { type Hit, rank } from '../client/rank.ts';
// Original queries and expected page patterns from the December UX study.
// An Aspire upgrade is not a NetScript upgrade.
import study from './search-study.json' with { type: 'json' };

export function checkStudy(index: Hit[]): void {
  for (const [cases, limit, required] of [[study.symbols, 1, 15], [study.tasks, 3, 24]] as const) {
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
