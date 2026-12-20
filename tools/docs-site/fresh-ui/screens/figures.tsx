import type { VNode } from 'preact';
import { Trend } from '@netscript/charts/trend';
import { Icon } from '@netscript/fresh-ui/primitives';
import { StatsGrid } from '@app/components/ui/stats-grid.tsx';
import type { ShopFigure } from './shop.ts';

/** The same five weeks on Overview and Orders. The figure states the change in text too. */
export function Figures({ figures, action }: {
  figures: readonly ShopFigure[];
  action?: (figure: ShopFigure) => VNode;
}) {
  return (
    <StatsGrid columns={4}>
      {figures.map((figure) => (
        <StatsGrid.Card
          key={figure.id}
          label={figure.label}
          badge={action?.(figure)}
          value={figure.value}
          change={figure.change}
          delta='up'
          tone={figure.accent}
          deltaTone={figure.tone}
          detail={figure.detail}
          icon={<Icon name={figure.icon} size={16} />}
          blockbars={<Trend values={figure.weeks} form='bars' />}
          sparkline={
            <Trend
              values={figure.weeks}
              suggest={figure.accent === 'primary' ? 'area' : 'line'}
            />
          }
        />
      ))}
    </StatsGrid>
  );
}
