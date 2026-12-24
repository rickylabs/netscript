/** The address of the documentation hub. */
export const HUB_PATH = '/docs/';
export const HUB_TITLE = 'NetScript Documentation';
export const HUB_INTRO: string =
  'NetScript runs typed services, data, durable workflows, identity, web interfaces and AI as ' +
  'one Aspire resource graph on Deno.';

/** Searches that a reader can try. A test asks for a result of each of them. */
export const SUGGESTIONS: readonly string[] = [
  'definePage',
  'drizzle rls',
  'sagas',
  'workers',
  'aspire',
  'mcp',
  'fresh ui',
];

/** A page with the name that the site gives it. */
export interface HubLink {
  readonly name: string;
  readonly href: string;
  /** The name of a package or a component has the type of the code. */
  readonly isCode?: boolean;
}

export interface HubPackage {
  readonly id: string;
  /** The area of the documentation that "Show ... docs" opens. */
  readonly area: string;
  /** What the package is, in 76 characters at most. */
  readonly line: string;
  readonly reference: string;
  readonly howTo?: HubLink;
  readonly explanation?: HubLink;
  /** The packages that this one imports, in alphabetical order. */
  readonly uses: readonly string[];
}

/** Packages that hang on one body of the figure. */
export interface HubGroup {
  readonly name: string;
  readonly packages: readonly HubPackage[];
}

export interface HubArea {
  readonly id: string;
  readonly name: string;
  /** The address of its own page, below which its pages stand. */
  readonly folder?: string;
  /** Pages of the area by their logical address. The ones that the hub names stand first. */
  readonly pages: readonly string[];
}

export interface HubPath {
  readonly title: string;
  readonly steps: readonly (HubLink & { readonly line: string })[];
}

/** What the island of the documentation hub receives from the server. */
export interface HubModel {
  /** The path where the site is published, with a slash at its end. */
  readonly mount: string;
  readonly paths: readonly HubPath[];
  readonly groups: readonly HubGroup[];
  readonly areas: readonly HubArea[];
  readonly suggestions: readonly string[];
}
