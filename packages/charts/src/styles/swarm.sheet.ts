// Written by scripts/build-styles.ts. Change the CSS files in src/styles instead.
const css: string = `@layer ns-chart.base, ns-chart.axis, ns-chart.question;
@layer ns-chart.question {
.ns-plot[data-chart='swarm']{[data-part='scale']{padding-block-start:1.5rem}[data-part='levels']{inset-block-start:0}[data-part='lane']{block-size:3.75rem;>svg{position:absolute;inset:0;inline-size:100%;block-size:100%;scale:var(--flow) 1;>path{stroke-width:clamp(2.5px,(100cqi - 4rem) / 70,5px);opacity:.78}}>[data-part='middle']{position:absolute;inset-block:0;inset-inline-start:calc(var(--x) * 100%);inline-size:2px;background:var(--plot-ink);translate:calc(var(--flow) * -50%) 0}}}
}
`;

export default css;
