import { SalesReport } from './sales-report.tsx';
import { Goal } from '@netscript/charts/goal';
import { Trend } from '@netscript/charts/trend';
import { Icon } from '@netscript/fresh-ui/primitives';
import { IconButton } from '@app/components/ui/icon-button.tsx';
import { Button } from '@app/components/ui/button.tsx';
import { Card } from '@app/components/ui/card.tsx';
import { FIGURES, money, REFUND_RATE, type ShopFigure, WEEKS } from './shop.ts';
import { Figures } from './figures.tsx';

const panel = (figure: ShopFigure) => 'weeks-' + figure.id;

function weeklyValue(figure: ShopFigure, value: number) {
  switch (figure.id) {
    case 'refund-rate':
      return value.toFixed(1) + '%';
    case 'revenue':
    case 'average-order':
      return money(value);
    case 'orders':
      return value.toLocaleString('en-US');
  }
}

function breakdown(figure: ShopFigure) {
  const label = figure.label + ' by week';
  return figure.id === 'average-order'
    ? (
      <Button
        variant='outline'
        class='shop-figure-action'
        aria-label={'Breakdown of ' + label.toLowerCase()}
        popovertarget={panel(figure)}
        icon={<Icon name='chevron-down' size={16} />}
      >
        Breakdown
      </Button>
    )
    : (
      <IconButton
        variant='outline'
        class='shop-figure-action'
        label={label}
        popovertarget={panel(figure)}
        icon={<Icon name='arrow-up-right' size={18} />}
      />
    );
}

function orderSlots(figure: ShopFigure) {
  const badge = breakdown(figure);
  if (figure.id !== 'refund-rate') return { badge };
  const limit = 2.5;
  return {
    badge,
    detail: (
      <>
        {figure.detail}
        <span class='shop-limit'>Limit {limit}%</span>
      </>
    ),
    ticks: (
      <div class='shop-refund' data-chart-marks='ticks'>
        <Goal title='Refund limit' value={REFUND_RATE} goal={limit} form='ring' />
      </div>
    ),
  };
}

/** The same weekly samples drive the small chart and its readable values. */
export function OrderFigures() {
  return (
    <>
      <Figures figures={FIGURES} slots={orderSlots} report={<SalesReport />} />
      {FIGURES.map((figure) => (
        <div
          key={figure.id}
          class='shop-weeks'
          popover='auto'
          id={panel(figure)}
          role='group'
          aria-label={figure.label + ' by week'}
        >
          <Card>
            <Card.Header>
              <h2 class='ns-card__title'>{figure.label} by week</h2>
              <IconButton
                label='Close breakdown'
                variant='outline'
                icon={<Icon name='x' />}
                popovertarget={panel(figure)}
                popovertargetaction='hide'
              />
            </Card.Header>
            <Card.Body>
              <Trend values={figure.weeks} suggest='area' />
              {figure.weeks.map((value, index) => (
                <p class='shop-row' key={WEEKS[index].label}>
                  <span>{WEEKS[index].label}</span>
                  <strong>{weeklyValue(figure, value)}</strong>
                </p>
              ))}
            </Card.Body>
          </Card>
        </div>
      ))}
    </>
  );
}
