/** The drawing that `content/drawings.ts` read for a figure. */
import type { VNode } from 'preact';
import type { Drawing } from '../../content/drawings.ts';
import { ArchitectureDiagram } from './architecture.tsx';
import { Answers } from './answers.tsx';
import { BenchmarkDrawing } from './benchmark.tsx';
import { CrashDrawing } from './crash.tsx';
import { OrderDrawing } from './order.tsx';
import { PlacementDrawing } from './placement.tsx';
import { ThemePicker } from './themes.tsx';

/** `full` is true where the drawing has the width of the whole page. */
export function FigureDrawing({ drawing, full }: { drawing: Drawing; full?: boolean }): VNode {
  switch (drawing.name) {
    case 'architecture':
      return <ArchitectureDiagram drawing={drawing} />;
    case 'answers':
      return <Answers answers={drawing.answers} />;
    case 'themes':
      return <ThemePicker {...drawing} />;
    case 'order':
      return <OrderDrawing order={drawing.order} />;
    case 'placement':
      return (
        <div class='docs-drawing'>
          <PlacementDrawing place={drawing.place} />
        </div>
      );
    case 'crash':
      return (
        <div class='docs-drawing'>
          <CrashDrawing times={drawing.times} receiver={drawing.receiver} full={full} />
        </div>
      );
    case 'benchmark':
      return (
        <div class='docs-drawing'>
          <BenchmarkDrawing benchmark={drawing.benchmark} />
        </div>
      );
  }
}
