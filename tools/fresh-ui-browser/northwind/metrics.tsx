import { ChartScope, createChart } from '@netscript/charts';
import { Icon } from '@netscript/fresh-ui/primitives';
import { StatsGrid } from '../../../packages/fresh-ui/registry/components/ui/stats-grid.tsx';

const Trend = createChart<{ day: number; amount: number }>();

// Sample observations for the four 30-day series. Each card states the change in text too.
const metrics = [
  {
    label: 'Net revenue',
    value: '$284,920',
    icon: 'chart',
    tone: 'primary',
    change: '8.2%',
    deltaTone: 'success',
    amounts: [150, 168, 162, 185, 207, 195, 225, 242, 235, 258, 273, 300],
  },
  {
    label: 'Orders',
    value: '3,182',
    icon: 'package',
    tone: 'success',
    change: '4.1%',
    deltaTone: 'success',
    amounts: [100, 130, 115, 173, 156, 181, 208, 196, 243, 257, 282, 300],
  },
  {
    label: 'Average order',
    value: '$89.54',
    icon: 'tag',
    tone: 'warning',
    change: '1.3%',
    deltaTone: 'destructive',
    amounts: [96, 92, 100, 88, 92, 84, 88, 80, 84, 88, 84, 86],
  },
  {
    label: 'Refund rate',
    value: '1.8%',
    icon: 'copy',
    tone: 'destructive',
    change: '0.2',
    deltaTone: 'warning',
    amounts: [1, 1.25, 1, 1.5, 1.25, 1.5, 1.75, 1.5, 2, 1.75, 1.75, 1.75],
  },
] as const;

export function Metrics({ tonal }: { tonal: boolean }) {
  return (
    <ChartScope settings={{ grid: 'none', axis: 'none', curve: 'smooth' }}>
      <StatsGrid columns={4} class='nw-metrics'>
        {metrics.map(({ label, value, icon, tone, change, deltaTone, amounts }) => {
          const hero = tonal && tone === 'primary';
          const down = deltaTone === 'destructive';
          const title = tonal
            ? label
            : label.replace('Average', 'Avg.').replace('Refund rate', 'Refunds');
          return (
            <StatsGrid.Card
              key={tone}
              variant={hero ? 'hero' : 'default'}
              tone={tone}
              label={hero ? title + ' · 30 days' : title}
              value={value}
              icon={!hero && <Icon name={icon} size={tonal ? 18 : 15} />}
              deltaTone={deltaTone}
              change={
                <>
                  {tonal
                    ? (
                      <Icon
                        name={down ? 'arrow-down-right' : 'arrow-up-right'}
                        size={hero ? 20 : 16}
                      />
                    )
                    : down
                    ? '−'
                    : '+'}
                  {tone === 'destructive' ? change + (tonal ? ' pts' : ' pt') : change}
                </>
              }
              detail={hero ? 'vs previous period' : tonal ? undefined : 'vs last month'}
              sparkline={(!tonal || hero) &&
                (
                  <Trend.Root
                    data={amounts.map((amount, day) => ({ day, amount }))}
                    title={label}
                    x='day'
                    zero={false}
                    form='trend'
                  >
                    {hero
                      ? <Trend.Area y='amount' label={label} />
                      : <Trend.Line y='amount' label={label} />}
                  </Trend.Root>
                )}
            />
          );
        })}
      </StatsGrid>
    </ChartScope>
  );
}
