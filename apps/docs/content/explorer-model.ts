/** One package of the System Explorer. */
export interface PackageNode {
  readonly id: string;
  readonly summary: string;
  readonly reference: string;
  readonly guide?: { readonly title: string; readonly href: string };
  /** The packages that this one imports, in alphabetical order. */
  readonly uses: readonly string[];
}
/** Packages that belong together, in the order of the page. */
export interface PackageGroup {
  readonly name: string;
  readonly packages: readonly PackageNode[];
}
export type Explorer = readonly PackageGroup[];
