/** The landing page of NetScript. */
import type { JSX } from 'preact';
import { Footer, Header } from './chrome.tsx';
import { assetUrl } from './links.ts';
import { Agents } from './sections/agents.tsx';
import { Benchmarks } from './sections/benchmarks.tsx';
import { Client } from './sections/client.tsx';
import { Closing } from './sections/closing.tsx';
import { Contracts } from './sections/contracts.tsx';
import { Deploy } from './sections/deploy.tsx';
import { Desktop } from './sections/desktop.tsx';
import { Hero } from './sections/hero.tsx';
import { Included } from './sections/included.tsx';
import { Interface } from './sections/interface.tsx';
import { Jobs } from './sections/jobs.tsx';
import { Levels } from './sections/levels.tsx';
import { Live } from './sections/live.tsx';
import { Pages } from './sections/pages.tsx';
import { Plugins } from './sections/plugins.tsx';
import { SignIn } from './sections/sign-in.tsx';
import { Start } from './sections/start.tsx';
import { Trace } from './sections/trace.tsx';
import { Why } from './sections/why.tsx';

export const TITLE =
  'NetScript, a TypeScript framework for full-stack web apps and distributed systems';
export const HEADLINE = 'A TypeScript framework for full-stack web apps and distributed systems.';
export const DESCRIPTION =
  'Pages, APIs, background jobs and AI agents in one project on Deno, Fresh and Preact.';

export function Landing(): JSX.Element {
  return (
    <>
      <a class='sr' href='#main'>Skip to content</a>
      <Header />
      <main id='main' data-landing='' data-base={assetUrl('')}>
        <Hero />
        <Why />
        <Levels />
        <Contracts />
        <Client />
        <Pages />
        <Interface />
        <Jobs />
        <Live />
        <SignIn />
        <Agents />
        <Plugins />
        <Trace />
        <Deploy />
        <Benchmarks />
        <Included />
        <div class='band band--end inked'>
          <Start />
          <Desktop />
          <Closing />
          <Footer />
        </div>
      </main>
    </>
  );
}
