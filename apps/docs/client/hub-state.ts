/**
 * The state that the search and the system view of the hub share. Neither side listens to the
 * other: both read it. Everything here is a pure function, so a test can play every event.
 */
import type { HubArea, HubGroup, HubModel, HubPackage } from '../content/hub-model.ts';
import { type Kind, kindOf, KINDS, logicalPath } from '../content/page-kind.ts';
import { inFigureOrder } from '../content/system-figure.ts';
import type { Hit } from './rank.ts';

export type KindChoice = 'All' | Kind;
export const KIND_CHOICES: readonly KindChoice[] = ['All', ...KINDS];

export interface HubState {
  /** The text in the field. */
  readonly query: string;
  readonly kind: KindChoice;
  /** The area that filters the documentation. The field shows it as a token. */
  readonly area?: string;
  /** What the search has found for the query, or the pages of the area. */
  readonly hits: readonly Hit[];
  /** The question that `hits` answers. The text of the pages adds to the same answer later. */
  readonly answered?: string;
  /** The address of the selected result. */
  readonly active?: string;
  /** The chosen package. */
  readonly focus: string;
  /** The package that "Reset view" returns to. */
  readonly home: string;
  /** The package that the address asks for. It is chosen when the results are here. */
  readonly wanted?: string;
}

export type HubEvent =
  | { readonly type: 'write'; readonly query: string }
  | { readonly type: 'answer'; readonly hits: readonly Hit[]; readonly isWhole: boolean }
  | { readonly type: 'select'; readonly url: string }
  | { readonly type: 'kind'; readonly kind: KindChoice }
  | { readonly type: 'look'; readonly id: string }
  | { readonly type: 'open area'; readonly area: string }
  | { readonly type: 'close area' }
  | { readonly type: 'reset' }
  | { readonly type: 'back' }
  | { readonly type: 'restore'; readonly state: Partial<HubState> };

export interface ResultRow {
  readonly hit: Hit;
  readonly path: string;
  /** The package whose reference page this is. */
  readonly package?: HubPackage;
}

export interface KindGroup {
  readonly kind: Kind;
  readonly rows: readonly ResultRow[];
}

/** The package that stands in the figure at rest. The System Explorer opens with the same one. */
export const FIRST = 'service';
export const isAtRest = ({ query, area }: HubState): boolean => !query.trim() && !area;

/** The words of a search. A package can be named with its scope. */
const wordsOf = (query: string) =>
  query.toLowerCase().replaceAll('@netscript/', '').split(/\s+/).filter(Boolean);

/** Three rows in the first group and two in the others. One row more is shown, not announced. */
export function rowsShown(count: number, isFirst: boolean, isPhone = false): number {
  const most = (isFirst ? 3 : 2) - (isPhone ? 1 : 0);
  return count <= most + 1 ? count : most;
}

/** What the model of the hub says about pages, packages and areas, ready to be asked. */
export class HubIndex {
  readonly mount: string;
  readonly packages: ReadonlyMap<string, HubPackage>;
  readonly areas: ReadonlyMap<string, HubArea>;
  /** The packages from top to bottom, as the figure shows them. */
  readonly order: readonly string[];
  readonly #references = new Map<string, HubPackage>();
  readonly #guides = new Map<string, string[]>();
  readonly #usedBy = new Map<string, string[]>();
  readonly #groups: ReadonlyMap<string, HubGroup>;

  constructor({ mount, groups, areas }: HubModel) {
    this.mount = mount;
    const packages = groups.flatMap((group) => group.packages);
    this.packages = new Map(packages.map((node) => [node.id, node]));
    this.areas = new Map(areas.map((area) => [area.id, area]));
    this.order = groups.flatMap(({ name, packages }) =>
      inFigureOrder({ name, packages: packages.map(({ id }) => id) })
    );
    this.#groups = new Map(groups.flatMap((group) => group.packages.map(({ id }) => [id, group])));
    for (const node of packages) {
      this.#references.set(this.pathOf(node.reference), node);
      for (const guide of [node.howTo, node.explanation]) {
        if (!guide) continue;
        const path = this.pathOf(guide.href);
        this.#guides.set(path, [...this.#guides.get(path) ?? [], node.id]);
      }
      for (const id of node.uses) this.#usedBy.set(id, [...this.#usedBy.get(id) ?? [], node.id]);
    }
  }

  /** The address of a page or a section inside the site, without its section. */
  pathOf = (href: string): string => logicalPath(href, this.mount);

  usedBy = (id: string): readonly string[] => (this.#usedBy.get(id) ?? []).toSorted();
  groupOf = (id: string): string => this.#groups.get(id)!.name;

  rest(): HubState {
    return { query: '', kind: 'All', hits: [], focus: FIRST, home: FIRST };
  }

  /** Whether a page belongs to an area. Pages that only list other pages do not count. */
  isInArea(id: string, path: string): boolean {
    const { folder, pages } = this.areas.get(id)!;
    if (pages.includes(path)) return true;
    return Boolean(folder) && path.startsWith(folder!) && path !== folder &&
      !/\/(?:how-to|components)\/$/.test(path);
  }

  /** The entries in which the reader searches. The hub does not find itself. */
  within(index: readonly Hit[], area?: string): readonly Hit[] {
    if (this.#part?.index !== index || this.#part.area !== area) {
      const hits = index.filter(({ url }) => {
        const path = this.pathOf(url);
        return path !== '/docs/' && (!area || this.isInArea(area, path));
      });
      this.#part = { index, area, hits };
    }
    return this.#part.hits;
  }
  #part?: { index: readonly Hit[]; area?: string; hits: readonly Hit[] };

  /** The packages that a result belongs to. */
  #ownersOf(url: string): readonly string[] {
    const path = this.pathOf(url);
    const reference = path.match(/^\/reference\/[^/]+\//)?.[0] ?? path;
    const node = this.#references.get(reference);
    return node ? [node.id] : this.#guides.get(path) ?? [];
  }

  /**
   * The package of a result. The figure keeps the one that it shows when the result belongs to it.
   * Of several it takes the first that the search names.
   */
  #follow(state: HubState, url: string): string {
    const owners = this.#ownersOf(url);
    const matches = this.matchesOf(state);
    if (owners.includes(state.focus)) return state.focus;
    const own = this.order.filter((id) => owners.includes(id));
    return own.find((id) => matches.includes(id)) ?? own[0] ?? state.focus;
  }

  rowOf(hit: Hit): ResultRow {
    const path = this.pathOf(hit.url);
    const isPage = hit.kind === 'Title' || hit.kind === 'Text';
    return { hit, path, package: isPage ? this.#references.get(path) : undefined };
  }

  /**
   * The results by the kind of their page. When a package has the words of the search in its name,
   * Reference stands first, else a group stands where its best result does.
   */
  groupsOf({ hits, query, area }: HubState): readonly KindGroup[] {
    const rows = hits.map((hit) => this.rowOf(hit));
    const words = wordsOf(query);
    if (!words.length) {
      // The pages of an area: the ones that the hub names first, then those of its folder.
      const pages = area ? this.areas.get(area)!.pages : [];
      const place = ({ path }: ResultRow) => pages.indexOf(path) >>> 0;
      rows.sort((a, b) => place(a) - place(b));
    }
    const level = ({ hit, package: node }: ResultRow) =>
      node && hit.kind !== 'Text'
        ? 0
        : hit.kind === 'Symbol' || hit.kind === 'Command'
        ? 1
        : hit.kind === 'Heading'
        ? 1 + (hit.level ?? 2)
        : hit.kind === 'Text'
        ? 9
        : 2;
    const groups = Map.groupBy(rows, ({ path }) => kindOf(path));
    const isNamed = words.length > 0 &&
      rows.some(({ package: node }) => node && words.every((word) => node.id.includes(word)));
    const order = words.length ? [...groups.keys()] : KINDS.filter((kind) => groups.has(kind));
    if (isNamed) order.sort((a, b) => Number(b === 'Reference') - Number(a === 'Reference'));
    return order.map((kind) => ({
      kind,
      rows: groups.get(kind)!.toSorted((a, b) => level(a) - level(b)),
    }));
  }

  /** The groups of the kind that the reader has chosen. */
  shownGroups(state: HubState): readonly KindGroup[] {
    const groups = this.groupsOf(state);
    return state.kind === 'All' ? groups : groups.filter(({ kind }) => kind === state.kind);
  }

  /** How many results each kind has. */
  countsOf(state: HubState): Readonly<Record<KindChoice, number>> {
    const counts: Record<KindChoice, number> = {
      All: state.hits.length,
      Tutorials: 0,
      'How-to': 0,
      Reference: 0,
      Explanation: 0,
    };
    for (const { url } of state.hits) counts[kindOf(this.pathOf(url))]++;
    return counts;
  }

  /**
   * The packages that a search names: every word is in the name, or one of them is, or the package
   * brings a symbol that was found. Without a search it is the packages of the area.
   */
  matchesOf({ query, area, hits }: HubState): readonly string[] {
    const own = this.order.filter((id) => !area || this.packages.get(id)!.area === area);
    const words = wordsOf(query);
    if (!words.length) return area ? own : [];
    const all = own.filter((id) => words.every((word) => id.includes(word)));
    if (all.length) return all;
    const some = own.filter((id) => words.some((word) => word.length > 1 && id.includes(word)));
    if (some.length) return some;
    const owners = new Set(
      hits.filter(({ kind }) => kind === 'Symbol').flatMap(({ url }) => this.#ownersOf(url)),
    );
    return own.filter((id) => owners.has(id));
  }

  /** The package that an address without `?package=` chooses. */
  #homeOf(area: string): string {
    return this.order.find((id) => this.packages.get(id)!.area === area) ?? FIRST;
  }

  #select(state: HubState, url: string): HubState {
    const focus = this.#follow(state, url);
    return { ...state, active: url, focus, home: focus };
  }

  reduce = (state: HubState, event: HubEvent): HubState => {
    switch (event.type) {
      case 'write': {
        if (event.query.trim()) return { ...state, query: event.query, wanted: undefined };
        return state.area
          ? { ...this.reduce(state, { type: 'open area', area: state.area }), query: event.query }
          : { ...this.rest(), query: event.query };
      }
      case 'answer': {
        const question = `${state.area ?? ''} ${state.query}`;
        let next: HubState = { ...state, hits: event.hits, answered: question };
        const counts = this.countsOf(next);
        // A list is never empty beside a count that is not 0.
        if (counts.All && !counts[next.kind]) next = { ...next, kind: 'All' };
        if (!wordsOf(state.query).length) return { ...next, active: undefined };
        if (!counts.All) {
          return event.isWhole
            ? { ...next, active: undefined, focus: FIRST, home: FIRST }
            : { ...next, active: undefined };
        }
        const isSame = state.answered === question &&
          event.hits.some(({ url }) => url === state.active);
        // More results for the same words do not take the reader away from the selected one.
        if (isSame) return next;
        const found = this.#select(next, this.shownGroups(next)[0].rows[0].hit.url);
        return { ...found, focus: state.wanted ?? found.focus, wanted: undefined };
      }
      case 'select':
        return this.#select(state, event.url);
      case 'kind': {
        const next = { ...state, kind: event.kind };
        if (!state.active) return next;
        const rows = this.shownGroups(next).flatMap(({ rows }) => rows);
        const isShown = rows.some(({ hit }) => hit.url === state.active);
        // The figure stays, only the selected row has to be one of the list.
        return isShown ? next : { ...next, active: rows[0]?.hit.url };
      }
      case 'look':
        return { ...state, focus: event.id };
      case 'open area': {
        const isOwn = this.packages.get(state.focus)!.area === event.area;
        const focus = isOwn ? state.focus : this.#homeOf(event.area);
        return { ...this.rest(), area: event.area, focus, home: focus };
      }
      case 'close area':
        return state.query.trim()
          ? { ...state, area: undefined }
          : { ...this.rest(), focus: state.focus };
      case 'reset':
        return { ...state, focus: state.home };
      case 'back':
        return state.query ? this.reduce(state, { type: 'write', query: '' }) : this.rest();
      case 'restore':
        return { ...state, ...event.state };
    }
  };

  /** Read `?q=`, `?area=` and `?package=`. What the hub does not know is left out. */
  read(search: string): HubState {
    const values = new URLSearchParams(search);
    const area = values.get('area') ?? undefined;
    const known = area && this.areas.has(area) ? area : undefined;
    const home = known ? this.#homeOf(known) : FIRST;
    const id = values.get('package') ?? '';
    const wanted = this.packages.has(id) ? id : undefined;
    const query = values.get('q') ?? '';
    return { ...this.rest(), query, area: known, home, focus: wanted ?? home, wanted };
  }

  /** The address that keeps this view, from its `?` on, or nothing at rest. */
  write({ query, area, focus, home }: HubState): string {
    const values = new URLSearchParams();
    if (query.trim()) values.set('q', query.trim());
    if (area) values.set('area', area);
    const start = query.trim() ? home : area ? this.#homeOf(area) : FIRST;
    if (focus !== start) values.set('package', focus);
    return values.size ? `?${values}` : '';
  }
}

/** Where a result stands, without what its group and the area in the field already say. */
export function placeOfRow(
  { hit, package: node }: ResultRow,
  hub: HubIndex,
  pageHit: Hit | undefined,
  area?: string,
): string {
  if (node) return area ? 'Package' : `Package in ${hub.areas.get(node.area)!.name}`;
  if (hit.kind === 'Command') return 'Command';
  if (hit.kind === 'Symbol') {
    const what = hit.place ? hit.place[0].toUpperCase() + hit.place.slice(1) : 'Symbol';
    return `${what} in ${hit.page.replace('@netscript/', '')}`;
  }
  const own = area && hub.areas.get(area)!.name;
  const steps = (pageHit?.place ?? hit.place)?.split(' / ') ?? [];
  if (hit.kind === 'Heading' || hit.kind === 'Error') steps.push(hit.page);
  return steps.filter((step) => step !== 'Recipes' && step !== own)
    .map((step) => step.replace('@netscript/', '')).join(' / ');
}

/** The sentence of a result, when it says more than its name and its page. */
export function sentenceOf(hit: Hit): string {
  const text = hit.summary.replace(/\{@link(?:code|plain)?\s+([^}]+)\}/g, '$1').trim();
  return text === hit.name || text === hit.page ? '' : text;
}

/** Split a text where the words of the search stand in it. */
export function marked(text: string, query: string): readonly (readonly [string, boolean])[] {
  const phrase = query.trim();
  const words = text.toLowerCase().includes(phrase.toLowerCase()) ? [phrase] : wordsOf(query);
  const wanted = words.filter((word) => word.length > 1 || word === phrase);
  if (!wanted.length || !phrase) return [[text, false]];
  const pattern = wanted.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return text.split(new RegExp(`(${pattern})`, 'gi'))
    .map((part, i) => [part, i % 2 === 1] as const)
    .filter(([part]) => part);
}
