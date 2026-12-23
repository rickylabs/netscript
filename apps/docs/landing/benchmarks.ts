/** The measurements of the page, which the browser loads for the charts too. */
import { receipts } from '../content/benchmarks.ts';
import { type Measurements, pickMeasurements } from './data/benchmarks.ts';

export const measurements: Measurements = pickMeasurements(receipts);
