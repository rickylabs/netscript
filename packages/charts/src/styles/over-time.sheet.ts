// Written by scripts/build-styles.ts. Change the CSS files in src/styles instead.
const css: string = `@layer ns-chart.base, ns-chart.axis, ns-chart.question;
@layer ns-chart.question {
.ns-plot[data-form='pair']{[data-part='area']{background:color-mix(in oklab,var(--tone) 86%,var(--plot-surface))}[data-part='key'][data-tone='quiet']{--tone:color-mix(in oklab,var(--plot-1) 46%,var(--plot-surface))}[data-part='series'][data-tone='quiet']{[data-part='area']{background:color-mix(in oklab,var(--plot-surface) 46%,transparent)}[data-part='line'] > path{stroke-width:1.25px}}[data-part='readout'][data-rest]{padding:0.125rem 0.375rem;border-radius:max(var(--plot-radius),2px);background:var(--plot-surface);-webkit-text-stroke:0}}
}
`;

export default css;
