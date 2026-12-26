/** Small pictures of values, from the measures and colors of the theme function. */
import type { VNode } from 'preact';
import type { Scheme, SettingFacts, ThemeColors } from '../facts.ts';

export const GraySteps = ({ steps }: { steps: readonly string[] }): VNode => {
  const width = 100 / steps.length;
  const stops = steps.map((color, index) => `${color} ${index * width}% ${(index + 1) * width}%`);
  return <span class='steps' style={{ background: `linear-gradient(90deg, ${stops})` }} />;
};

export function Ground({ colors: [page, card, line] }: { colors: readonly string[] }): VNode {
  return (
    <span class='ground' style={{ background: page }}>
      <i style={{ background: card, borderColor: line }} />
    </span>
  );
}

interface AreaProps {
  readonly value: string;
  readonly isTop: boolean;
  readonly scheme: Scheme;
  readonly colors: ThemeColors;
  /** An own main color. The theme has another one for its areas. */
  readonly primary?: string;
}

/** A page with a sidebar or a top bar in the color of the value. */
export function Area({ value, isTop, scheme, colors, primary }: AreaProps): VNode {
  const fill = {
    dark: '#0d0e10',
    light: scheme === 'dark' ? '#3a4046' : '#d9dcd8',
    brand: primary ?? colors.brand,
  }[value] ?? colors.bg;
  return (
    <svg class='area' width='64' height='44' viewBox='0 0 64 44' aria-hidden='true'>
      <rect width='64' height='44' fill={colors.bg} />
      <path d={isTop ? 'M0 0h64v13H0z' : 'M0 0h20v44H0z'} fill={fill} />
      <path
        d={isTop ? 'M10 26h28M10 34h18' : 'M30 14h24M30 22h14'}
        stroke={colors.muted}
        stroke-width='3'
      />
    </svg>
  );
}

type Shapes = SettingFacts['shapes'];

export const ShadowCard = ({ value, shapes }: { value: string; shapes: Shapes }): VNode => {
  // Only menus have a shadow, so the picture shows one.
  const isMenu = value === 'menus';
  return (
    <span class='paper-card'>
      <i style={{ boxShadow: isMenu ? undefined : shapes.shadows[value].card }} />
      {isMenu && <i class='paper-card__menu' style={{ boxShadow: shapes.shadows.menus.menu }} />}
    </span>
  );
};

export const BorderCard = ({ value, shapes }: { value: string; shapes: Shapes }): VNode => (
  <span class='paper-card'>
    <i style={{ border: `${shapes.borders[value]}px solid #17181b` }} />
  </span>
);

export function LineCard({ value, shapes }: { value: string; shapes: Shapes }): VNode {
  const { border, rule } = shapes.lines[value];
  return (
    <span class='paper-card'>
      <i style={{ border: `1.5px solid ${border}` }}>
        <u style={{ background: rule }} />
      </i>
    </span>
  );
}
