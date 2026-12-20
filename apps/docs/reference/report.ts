import type { ModuleRecord } from './types.ts';

export interface PackageReport {
  readonly package: string;
  readonly modules: number;
  /** Exported names. One that several modules of the package export counts once. */
  readonly names: number;
  readonly withoutDescription: readonly string[];
}

/** Count the names of each package that have no JSDoc text. */
export function reportPackages(modules: readonly ModuleRecord[]): readonly PackageReport[] {
  const groups = Object.groupBy(modules, (module) => module.package);
  return Object.entries(groups).map(([name, modules = []]) => {
    const names = new Map(
      modules.flatMap((module) =>
        module.names.map((record) => {
          const { file, line } = record.source;
          return [`${record.name} ${file}:${line}`, record] as const;
        })
      ),
    );
    return {
      package: name,
      modules: modules.length,
      names: names.size,
      withoutDescription: [...names.values()]
        .filter(({ description }) => !description)
        .map(({ name, source }) => `${source.file}:${source.line} ${name}`),
    };
  });
}

/** The report as a Markdown table. */
export function writeReport(reports: readonly PackageReport[]): string {
  const sum = (count: (report: PackageReport) => number) =>
    reports.reduce((total, report) => total + count(report), 0);
  const row = (name: string, modules: number, names: number, missing: number) =>
    `| ${name} | ${modules} | ${names} | ${missing} |`;
  return [
    '| Package | Modules | Names | Without a description |',
    '| --- | ---: | ---: | ---: |',
    ...reports.map((report) =>
      row(report.package, report.modules, report.names, report.withoutDescription.length)
    ),
    row(
      'Total',
      sum(({ modules }) => modules),
      sum(({ names }) => names),
      sum(({ withoutDescription }) => withoutDescription.length),
    ),
  ].join('\n');
}
