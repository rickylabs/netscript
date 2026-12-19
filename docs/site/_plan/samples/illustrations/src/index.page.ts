/** The page that holds all three illustrations. */

export const index = (b: Record<string, string>) =>
  `<main class="page"><header class="top sim"><span class="brand">NetScript</span><button type="button" class="theme need" role="switch" aria-checked="false"><span>Dark mode</span><i></i></button></header>
<div class="sim head"><h1>Jobs, workflows and streams</h1>
<p class="lead">Each simulation follows the retry, timeout and replay rules of the NetScript runtime. Crash a process or cut a connection to see the recovery.</p></div>
${b.jobs}
${b.workflow}
${b.stream}
</main>`;

export const indexCss =
  `body{margin:0;background:#f9f9f8}:root[data-theme=dark] body{background:#0f1113}@media(prefers-color-scheme:dark){:root:not([data-theme=light]) body{background:#0f1113}}
.page{max-width:746px;margin:0 auto;padding:0 6px 80px 2px}@media(min-width:380px){.page{padding-inline:16px}}
.page section{padding-top:72px}.page .top{display:flex;align-items:center;justify-content:space-between;height:72px}.page .brand{font-weight:600;font-size:17px;letter-spacing:-.01em}
.page .head{padding-top:40px}.page h1{font:500 40px/46px "Host Grotesk",system-ui,sans-serif;letter-spacing:-.025em;text-wrap:balance;margin:0}.page .head .lead{font-size:18px;line-height:28px;margin:14px 0 0}
@media(max-width:600px){.page h1{font-size:32px;line-height:38px}.page section{padding-top:56px}.page .head{padding-top:20px}}
.page .theme{display:flex;align-items:center;gap:12px;height:44px;font-size:15px}.page .theme i{position:relative;width:44px;height:24px;background:var(--well);box-shadow:inset -3px 0 var(--wall-r),inset 0 3px var(--wall-t)}
.page .theme i::after{content:"";position:absolute;left:4px;top:2px;width:18px;height:18px;background:var(--plate);border:1px solid var(--ink);transition:transform .18s cubic-bezier(.2,0,0,1);box-sizing:border-box;filter:drop-shadow(-2px 2px 0 var(--side-l))}
.page .theme[aria-checked=true] i::after{transform:translateX(20px)}@media(prefers-reduced-motion:reduce){.page .theme i::after{transition:none}}`;
