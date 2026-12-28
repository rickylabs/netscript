// Written by scripts/build-styles.ts. Change the CSS files in src/styles instead.
const css: string = `@layer ns-chart.base, ns-chart.axis, ns-chart.question;
@layer ns-chart.question {
.ns-plot:is([data-form='curve'],[data-form='mirror']) [data-part='area']{background:color-mix(in oklab,var(--tone) 12%,transparent)}
.ns-plot[data-form='mirror'] :is([data-part='axis-y'],[data-part='grid']){visibility:hidden}
.ns-plot[data-form='dots']{--plot-height:var(--ns-chart-height,10rem);:is([data-part='axis-y'],[data-part='grid']>i:not([data-zero])){visibility:hidden}[data-part='plot']{isolation:isolate}[data-part='rule']{--edge:none;z-index:-1}}
.ns-plot[data-form='bands']{--plot-height:max(12.5rem,var(--ns-chart-height,0px));:is([data-part='axis-y'],[data-part='grid']>i:not([data-zero])){visibility:hidden}[data-part='series']{--ky:calc(.36 / (var(--y1) - var(--y0)))}[data-part='bands']{>i{inset-block:1.75rem auto;block-size:2rem}>[data-part='wide']{border-radius:var(--plot-radius);background:color-mix(in oklab,var(--tone) 14%,transparent)}>[data-part='half']{border-radius:0;mask:none}>[data-part='middle']{inset-block-start:1.375rem;inline-size:3px;block-size:2.75rem;background:var(--plot-ink);box-shadow:0 0 0 1.5px var(--plot-surface);translate:calc(var(--flow) * -50%) 0}>[data-part='span']{inset-block-start:4.375rem;block-size:.3125rem;border:1px solid var(--plot-label);border-block-end:0;& ~ [data-part='span']{inset-block-start:6.125rem}}>[data-part='text']{inset-block:4.75rem auto;&:nth-last-child(3){inset-block-start:0;font-weight:min(550,var(--plot-strong))}&:last-child{inset-block-start:6.5rem}}}}
}
`;

export default css;
