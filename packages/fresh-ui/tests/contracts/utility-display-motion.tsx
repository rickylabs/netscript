import { Carousel } from '../../registry/components/ui/carousel.tsx';
import type { ContractKeyboardFixture, ContractRenderFixture } from './style-provider.ts';

export const displayMotionFixtures: readonly ContractRenderFixture[] = [
  ...(['horizontal', 'vertical'] as const).flatMap((orientation) =>
    (['outside', 'inside'] as const).flatMap((controls) =>
      [false, true].flatMap((dots) =>
        [false, true].map((counter) => ({
          component: 'carousel',
          scenario: `${orientation}/${controls}/${dots}/${counter}`,
          props: ['label', 'slides', 'orientation', 'controls', 'dots', 'counter', 'defaultIndex'],
          parts: [
            'viewport',
            'slide',
            'previous',
            'next',
            ...(dots ? ['dots', 'dot'] : []),
            ...(counter ? ['counter'] : []),
            ...(dots || counter ? ['pagination'] : []),
          ],
          attributes: ['data-orientation', 'data-controls'],
          render: () => (
            <Carousel
              label='Projects'
              orientation={orientation}
              controls={controls}
              dots={dots}
              counter={counter}
              defaultIndex={1}
              slides={[{ label: 'One', content: <a href='#one'>Project One</a> }, {
                label: 'Two',
                content: <a href='#two'>Project Two</a>,
              }]}
            />
          ),
        }))
      )
    )
  ),
  {
    component: 'carousel',
    scenario: 'empty',
    props: ['label', 'slides', 'counter'],
    parts: ['viewport', 'empty', 'counter'],
    render: () => <Carousel label='Empty' slides={[]} counter />,
  },
];

export const displayMotionKeyboard: readonly ContractKeyboardFixture[] = [
  {
    component: 'carousel',
    scenario: 'native-controls-and-boundaries',
    keys: ['Tab', 'Shift+Tab', 'Enter', 'Space'],
    expectation:
      'Native controls move one bounded slide and retain focus; inactive slide content is inert after hydration.',
  },
];
