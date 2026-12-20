// Written by scripts/build-styles.ts. Change the CSS files in src/styles instead.
const css: string = `@layer ns-chart.base, ns-chart.axis, ns-chart.question;
@layer ns-chart.question {
.ns-plot[data-chart='rows'] [data-part='lane']{block-size:1.25rem;>i{inline-size:max(1px,var(--q) * 100% * var(--ns-plot-grow) - 1.5px);border-radius:0;&:last-child{border-start-end-radius:var(--r);border-end-end-radius:var(--r)}}&[data-cut]::after{content:'';position:absolute;inset-block:-.125rem;inset-inline-end:.875rem;inline-size:.375rem;background:var(--plot-surface);transform:skewX(-18deg)}}
}
`;

export default css;
