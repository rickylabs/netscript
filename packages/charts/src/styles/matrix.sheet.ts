// Written by scripts/build-styles.ts. Change the CSS files in src/styles instead.
const css: string = `@layer ns-chart.base, ns-chart.axis, ns-chart.question;
@layer ns-chart.question {
.ns-plot [data-part='matrix']{--head:calc(min(var(--letters),14) * 1ch + .5rem);--gap:3px;--cell:1.625rem;table-layout:fixed;inline-size:100%;min-inline-size:calc(var(--head) + var(--columns) * (var(--digits,0) * 1ch + .6875rem));border-collapse:separate;border-spacing:var(--gap);&:not([data-numbers]){min-inline-size:0}:is(th,td){padding:0;font-weight:400;text-align:center}:is(thead td,tbody th,tfoot th){position:sticky;inset-inline-start:0;z-index:1;inline-size:var(--head);background:var(--plot-surface);color:var(--plot-label);text-align:start;overflow-wrap:anywhere}tbody th[data-peak]{color:inherit;font-weight:var(--plot-strong)}thead th{color:var(--plot-label)}td{position:relative}tbody td{block-size:var(--cell);border-radius:min(var(--plot-radius),6px)}[data-tint][data-peak]{outline:2px solid var(--plot-ink);outline-offset:0}td>i{display:block;margin-inline:auto}td>span{white-space:nowrap}[data-part='sum']{font-weight:var(--plot-strong)}}
.ns-plot [data-part='scroll']:has(>[data-part='matrix']){overflow-x:auto;scrollbar-width:thin;+ [data-part='along']{margin-inline-start:calc(min(var(--letters),14) * 1ch + .5rem + 6px)}}
.ns-plot:is([data-form='cells'],[data-form='sheet']) [data-part='matrix']{tbody [data-none]{background:color-mix(in oklab,var(--plot-track) 50%,transparent)}&[data-numbers]{--cell:2rem}}
.ns-plot[data-form='dots'] [data-part='matrix']{tbody td:not([data-none])::before{content:'';position:absolute;inset:0;margin:auto;inline-size:3px;block-size:3px;border-radius:50%;background:var(--plot-axis)}i{--tone:var(--plot-1);--dim:55%;position:relative;inline-size:calc(sqrt(var(--part)) * min(100%,1.625rem) * var(--ns-plot-grow));aspect-ratio:1;border-radius:50%}&[data-numbers] td{--cell:3.25rem;vertical-align:bottom;&:not([data-none])::before{inset-block-end:1.375rem}>i{position:absolute;inset:0 0 1.375rem;margin:auto}}}
}
`;

export default css;
