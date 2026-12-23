/** The measurements of the page. The browser loads those of the charts too. */
import edition from '../content/benchmark-edition1.json' with { type: 'json' };
import { receipts } from '../content/benchmarks.ts';
import { type Measurements, pickMeasurements, pickWindows } from './data/benchmarks.ts';
import type { WindowKind } from './data/desktop.ts';

export const measurements: Measurements = pickMeasurements(receipts, edition);
export const windows: readonly WindowKind[] = pickWindows(edition);
