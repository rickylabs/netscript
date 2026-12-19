// Written by scripts/build-styles.ts. Change the CSS files in src/styles instead.
const css: string = `@layer ns-chart.base, ns-chart.axis, ns-chart.question;
@layer ns-chart.question {
.ns-plot:is([data-form='curve'],[data-form='mirror']) [data-part='area']{background:color-mix(in oklab,var(--tone) 12%,transparent)}
.ns-plot[data-form='mirror'] :is([data-part='axis-y'],[data-part='grid']){visibility:hidden}
.ns-plot[data-form='dots']{--plot-height:var(--ns-chart-height,10rem);:is([data-part='axis-y'],[data-part='grid'] > i:not([data-zero])){visibility:hidden}}
.ns-plot[data-form='bands']{--plot-height:var(--ns-chart-height,11rem);:is([data-part='axis-y'],[data-part='grid'] > i:not([data-zero])){visibility:hidden}[data-part='series']{--ky:calc(0.36 / (var(--y1) - var(--y0)))}[data-part='bands']{position:absolute;inset:1.5rem 0 auto;block-size:2rem;> i{inset-block:0}> [data-part='wide']{border-radius:var(--plot-radius);background:color-mix(in oklab,var(--tone) 24%,transparent)}> [data-part='half']{border-radius:0;mask:none}> [data-part='middle']{inset-block:-0.4rem;inline-size:3px;background:var(--plot-ink);box-shadow:0 0 0 1.5px var(--plot-surface);translate:calc(var(--flow) * -50%) 0;> b{position:absolute;inset-block-end:100%;inset-inline-start:50%;white-space:nowrap;translate:calc(var(--flow) * -50%) -0.125rem}}> span{inset-block-start:calc(100% + 0.75rem);block-size:0.5rem;border-inline:1px solid var(--plot-label);&[data-second]{inset-block-start:calc(100% + 2rem)}&::before{content:'';position:absolute;inset-block-start:50%;inset-inline:0;border-block-start:1px solid var(--plot-label)}> b{position:absolute;inset-block-start:50%;inset-inline-start:calc(100% + 0.5rem);font-weight:400;white-space:nowrap;translate:0 -50%}}}}
}
`;

export default css;
