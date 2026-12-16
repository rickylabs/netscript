// Preserve provenance without publishing excerpts, local receipts or aggregate scores.
type Evidence = { url: string };
type Cell = {
  level: string;
  summary?: string;
  verification?: string;
  reason?: string;
  limits?: string;
  packages: Array<{ name: string; version: string }>;
  evidence: Evidence[];
  timedPath?: { what: string; by: string; passed: boolean; checks: string[] };
  upcoming?: Cell & { version: string };
};
type Framework = {
  id: string;
  label: string;
  version: string;
  checked: boolean;
  cells: Record<string, Cell>;
};
export type CapabilityReport = {
  schemaVersion: string;
  generatedAt: string;
  groups: Record<string, string>;
  capabilities: Array<{ id: string; group: string; title: string; question: string }>;
  frameworks: Framework[];
};
const levels = [
  'included',
  'first-party',
  'integration',
  'third-party',
  'custom',
  'unsupported',
  'not-applicable',
  'unverified',
];
type PublishedEntry = Pick<Cell, 'level' | 'summary' | 'limits' | 'reason' | 'verification'> & {
  packages: string[];
  sources: string[];
};
function entry(c: Cell): PublishedEntry {
  if (!levels.includes(c?.level)) throw Error('Unknown capability level');
  const sources = [
    ...new Set(c.evidence.map(({ url }) => {
      if (new URL(url).protocol !== 'https:') throw Error('Invalid evidence link');
      return url;
    })),
  ];
  if (!sources.length && !['unverified', 'not-applicable'].includes(c.level) && !c.reason) {
    throw Error('Missing capability evidence');
  }
  return {
    level: c.level,
    summary: c.summary,
    limits: c.limits,
    reason: c.reason,
    verification: c.verification,
    packages: c.packages.map((p) => p.name + '@' + p.version),
    sources,
  };
}

export function capabilities(report: CapabilityReport): {
  generatedAt: string;
  groups: CapabilityReport['groups'];
  items: CapabilityReport['capabilities'];
  frameworks: Array<
    Pick<Framework, 'id' | 'label' | 'version'> & {
      cells: Array<
        PublishedEntry & {
          timed?: { by: string; what: string };
          upcoming?: PublishedEntry & { version: string };
        }
      >;
    }
  >;
} {
  if (
    report.schemaVersion !== 'capability-matrix/1.1.0' ||
    !Number.isFinite(Date.parse(report.generatedAt))
  ) throw Error('Unknown capability report');
  const frameworks = report.frameworks.filter((f) => f.checked === true).map((f) => {
    const cells = report.capabilities.map(({ id, group }) => {
      const c = f.cells[id];
      if (!report.groups[group] || !c) throw Error('Incomplete capability ' + id);
      return {
        ...entry(c),
        timed: c.timedPath?.passed ? { by: c.timedPath.by, what: c.timedPath.what } : undefined,
        upcoming: c.upcoming ? { ...entry(c.upcoming), version: c.upcoming.version } : undefined,
      };
    });
    return { id: f.id, label: f.label, version: f.version, cells };
  });
  if (frameworks[0]?.id !== 'netscript' || frameworks.length < 2) {
    throw Error('Missing framework pair');
  }
  return {
    generatedAt: report.generatedAt,
    groups: report.groups,
    items: report.capabilities,
    frameworks,
  };
}
