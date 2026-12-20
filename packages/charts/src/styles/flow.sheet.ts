// Written by scripts/build-styles.ts. Change the CSS files in src/styles instead.
const css: string = `@layer ns-chart.base, ns-chart.axis, ns-chart.question;
@layer ns-chart.question {
.ns-plot[data-chart='flow']{[data-part='scroll']{overflow-x:auto;scrollbar-width:thin}[data-part='flow']{--room:min(calc(var(--letters) * 1.1ch + 1.25rem),34cqi);position:relative;block-size:calc(var(--tall) * 1rem);min-inline-size:calc(var(--levels) * 5.5rem);margin-inline-end:var(--room)}[data-part='band']{position:absolute;inset-block:0;inset-inline-start:calc(var(--x) * 100% + .25rem);inline-size:calc(var(--w) * 100% - .25rem);block-size:100%;pointer-events:none;scale:var(--flow) 1;>path{stroke:none;fill:color-mix(in oklab,var(--tone) 26%,transparent);pointer-events:auto;transition:opacity var(--quick)}}[data-part='node']{position:absolute;inset-inline-start:calc(var(--x) * 100%);inset-block-start:calc(var(--y) * 100%);inline-size:calc(100% / var(--levels));block-size:calc(var(--h) * 100%);pointer-events:none;&[data-last]{inline-size:var(--room)}>i{position:absolute;inset-block:0;inline-size:.25rem;min-block-size:2px;background:var(--tone)}>p{position:absolute;inset-inline:.625rem 0;inset-block-start:50%;display:grid;line-height:1.125rem;translate:0 -50%}&:not([data-last])>p{-webkit-text-stroke:var(--plot-halo);paint-order:stroke fill}bdi{overflow:hidden;color:var(--plot-label);text-overflow:ellipsis;white-space:nowrap}}@media (hover:hover){[data-part='flow']:has(path:hover) path:not(:hover){opacity:.4}}}
}
`;

export default css;
