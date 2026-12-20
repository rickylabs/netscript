import { ChartScope, createChart } from '@netscript/charts';
import { Icon } from '@netscript/fresh-ui/primitives';
import { StatsGrid } from '@app/components/ui/stats-grid.tsx';
import type { ShopFigure } from './shop.ts';

const Weekly = createChart<{ week: number; value: number }>();

/** The same five weeks on Overview and Orders. The figure states the change in text too. */
export function Figures({ figures }: { figures: readonly ShopFigure[] }) {
  return (
    <StatsGrid columns={4}>
      {figures.map((figure) => (
        <StatsGrid.Card
          key={figure.label}
          label={figure.label}
          value={figure.value}
          change={figure.change}
          delta='up'
          tone={figure.accent}
          deltaTone={figure.tone}
          detail={figure.detail}
          icon={<Icon name={figure.icon} size={16} />}
          sparkline={
            <ChartScope settings={{ grid: 'none', axis: 'none', curve: 'smooth' }}>
              <Weekly.Root
                data={figure.weeks.map((value, week) => ({ week, value }))}
                title={figure.label}
                x='week'
                zero={false}
                form='trend'
              >
                {figure.accent === 'primary'
                  ? <Weekly.Area y='value' label={figure.label} />
                  : <Weekly.Line y='value' label={figure.label} />}
              </Weekly.Root>
            </ChartScope>
          }
        />
      ))}
    </StatsGrid>
  );
}
