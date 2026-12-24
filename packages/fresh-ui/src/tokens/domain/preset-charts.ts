import type { ChartSettings } from '../theme/chart-settings.ts';

const cloud: ChartSettings = {
  marks: 'soft',
  axis: 'left',
  grid: 'dashed',
  readout: 'card',
  curve: 'smooth',
  forms: { time: 'bars', share: 'ring', ranking: 'bars', spread: 'bands' },
};
const ledger: ChartSettings = {
  marks: 'solid',
  axis: 'right',
  grid: 'lines',
  readout: 'cross',
  curve: 'straight',
  forms: { time: 'line', share: 'columns', ranking: 'trends', spread: 'bands' },
};
const signal: ChartSettings = {
  marks: 'ticks',
  axis: 'left',
  grid: 'dashed',
  readout: 'dark',
  curve: 'straight',
  forms: { time: 'bars', share: 'waffle', ranking: 'line', spread: 'bars' },
};
const cupertino: ChartSettings = {
  marks: 'solid',
  axis: 'right',
  grid: 'dashed',
  readout: 'card',
  curve: 'smooth',
  forms: { time: 'pills', share: 'ring', ranking: 'rings', spread: 'curve' },
};
const liquid: ChartSettings = {
  marks: 'soft',
  axis: 'inside',
  grid: 'none',
  readout: 'flag',
  curve: 'smooth',
  forms: { time: 'area', share: 'arc', ranking: 'line', spread: 'curve' },
};
const fluent: ChartSettings = {
  marks: 'solid',
  axis: 'left',
  grid: 'lines',
  readout: 'card',
  curve: 'straight',
  forms: { time: 'area', share: 'columns', ranking: 'bars', spread: 'bands' },
};

/**
 * The charts of each theme: how the marks, the axis and the readout look, and which form answers
 * the four questions that a dashboard asks most. Other questions keep the form that suits the data.
 */
export const PRESET_CHARTS: Readonly<Record<string, ChartSettings>> = {
  'ns-one': {
    marks: 'outline',
    axis: 'left',
    grid: 'dots',
    readout: 'card',
    curve: 'smooth',
    forms: { time: 'area', share: 'ring', ranking: 'trends', spread: 'mirror' },
  },
  'studio-utility': {
    marks: 'ticks',
    axis: 'right',
    grid: 'lines',
    readout: 'cross',
    curve: 'step',
    forms: { time: 'area', share: 'blocks', ranking: 'bars', spread: 'bars' },
  },
  'studio-cloud': cloud,
  'studio-workshop': {
    marks: 'hatch',
    axis: 'left',
    grid: 'dots',
    readout: 'note',
    curve: 'smooth',
    highlight: 'peak',
    forms: { time: 'bars', share: 'blocks', ranking: 'bars', spread: 'bars' },
  },
  'studio-playful': {
    marks: 'solid',
    axis: 'inside',
    grid: 'none',
    readout: 'flag',
    curve: 'smooth',
    forms: { time: 'pills', share: 'bubbles', ranking: 'units', spread: 'dots' },
  },
  'studio-ledger': ledger,
  'studio-atelier': {
    marks: 'outline',
    axis: 'left',
    grid: 'none',
    readout: 'note',
    curve: 'smooth',
    forms: { time: 'slim', share: 'arc', ranking: 'line', spread: 'curve' },
  },
  'studio-signal': signal,
  ledger,
  signal,
  glass: liquid,
  'macos-27': cupertino,
  'apple-classic': cupertino,
  'fluent-2-web': fluent,
  tonal: {
    marks: 'soft',
    axis: 'left',
    grid: 'lines',
    readout: 'dark',
    curve: 'smooth',
    forms: { time: 'bars', share: 'waffle', ranking: 'trends', spread: 'dots' },
  },
  bloom: {
    marks: 'solid',
    axis: 'inside',
    grid: 'none',
    readout: 'flag',
    curve: 'smooth',
    forms: { time: 'slim', share: 'bubbles', ranking: 'rings', spread: 'mirror' },
  },
  cupertino,
  liquid,
  fluent,
  brutal: {
    marks: 'hatch',
    axis: 'left',
    grid: 'lines',
    readout: 'note',
    curve: 'straight',
    forms: { time: 'area', share: 'map', ranking: 'bars', spread: 'bars' },
  },
  filigrane: {
    marks: 'outline',
    axis: 'inside',
    grid: 'dashed',
    readout: 'note',
    curve: 'smooth',
    forms: { time: 'area', share: 'ring', ranking: 'line', spread: 'mirror' },
  },
  terminal: {
    marks: 'ticks',
    axis: 'left',
    grid: 'dots',
    readout: 'cross',
    curve: 'step',
    forms: { time: 'bars', share: 'blocks', ranking: 'bars', spread: 'bars' },
  },
  pixel: {
    marks: 'squares',
    axis: 'left',
    grid: 'none',
    readout: 'dark',
    curve: 'step',
    forms: { time: 'bars', share: 'waffle', ranking: 'units', spread: 'dots' },
  },
  tactile: {
    marks: 'squares',
    axis: 'left',
    grid: 'dots',
    readout: 'dark',
    curve: 'step',
    forms: { time: 'bars', share: 'waffle', ranking: 'units', spread: 'dots' },
  },
};
