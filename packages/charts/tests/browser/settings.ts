import type { ChartSettings } from '../../src/domain/questions.ts';

/** Settings of six invented themes. Together they use every value of every setting. */
export const SETTINGS: Readonly<Record<string, ChartSettings>> = {
  plain: {},
  ticks: {
    marks: 'ticks',
    axis: 'none',
    grid: 'none',
    readout: 'dark',
    highlight: 'peak',
    forms: { time: 'weeks', spread: 'bands' },
  },
  squares: {
    marks: 'squares',
    axis: 'right',
    grid: 'dots',
    readout: 'flag',
    curve: 'step',
    forms: { time: 'stack', spread: 'dots' },
  },
  hatch: {
    marks: 'hatch',
    axis: 'inside',
    grid: 'dashed',
    readout: 'note',
    curve: 'straight',
    forms: { time: 'diff', spread: 'curve' },
  },
  soft: {
    marks: 'soft',
    axis: 'left',
    grid: 'lines',
    readout: 'cross',
    forms: { time: 'pills', spread: 'mirror' },
  },
  outline: {
    marks: 'outline',
    axis: 'left',
    grid: 'lines',
    readout: 'card',
    forms: { time: 'bars', spread: 'bars' },
  },
};
