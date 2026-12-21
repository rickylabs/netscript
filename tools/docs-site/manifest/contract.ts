/** Build-only interchange. Page and navigation keys are logical paths. Article URLs are mounted. */
export interface DocsSiteManifest {
  schemaVersion: 1;
  baseUrl: string;
  generatedAt: string;
  releaseVersion: string;
  /** Sibling directory of this JSON file. Never publish the manifest itself. */
  outputDirectory: string;
  pages: ManifestPage[];
  navigation: { navLanes: ManifestLane[] };
  redirects: { from: string; to: string; fragment?: string }[];
  assets: ManifestAsset[];
  agentFiles: { index: string; full: string; twins: string[] };
}

export interface ManifestLink {
  href: string;
  label: string;
}

export interface ManifestNode {
  label: string;
  /** A grouping folder can have children without an overview page. */
  href?: string;
  order: number;
  children: ManifestNode[];
}

export interface ManifestLane extends ManifestLink {
  id: string;
  subtitle: string;
  sort: string;
  children: ManifestNode[];
}

export interface ManifestPage {
  logicalUrl: string;
  sourcePath: string;
  title: string;
  description: string;
  lane: string;
  order: number;
  navTitle: string;
  navHide: boolean;
  pageKind: 'markdown' | 'vento' | 'generated' | 'redirect';
  indexingPolicy: 'index' | 'noindex';
  articleHtml: string;
  headings: { level: number; id: string; text: string }[];
  markdownTwin?: {
    outputRelativePath: string;
    source: 'docs/site/_plugins/ai-tooling.ts';
    content: string;
  };
  breadcrumbs: { label: string; href?: string }[];
  prev?: ManifestLink;
  next?: ManifestLink;
  referencedAssets: string[];
}

export interface ManifestAsset {
  logicalUrl: string;
  outputRelativePath: string;
  sourcePath?: string;
  mediaType: string;
}
