/** A letter from the person who made NetScript. */
import type { JSX } from 'preact';
import { Kept } from '../parts.tsx';

export function Why(): JSX.Element {
  return (
    <section class='sec wrap why' id='why'>
      <div class='sec__head'>
        <h2 class='title'>Why NetScript</h2>
        <div class='letter'>
          <p>
            I'm a software engineer. I started with C, C++ and Java, and today I'm familiar with
            most languages at most levels.
          </p>
          <p>
            Most people wonder why anyone still builds web software in a language other than
            TypeScript. It is the typed language over JavaScript, which is what the web engine
            speaks, so it looks like the obvious choice. But despite the number of JavaScript
            frameworks out there, none truly offers what makes so many engineers stick to their own
            language: a truly batteries-included framework.
          </p>
          <p>
            You'll find NestJS, if you love verbosity (yes Java, looking at you). You'll find
            Next.js, if you want all that overhead and still have to grab external libraries. I
            worked with React for more than 10 years, and if you're not shipping{' '}
            <Kept>cross-platform</Kept>{' '}
            software, it's way too much overhead. If you're looking for durable jobs, events,
            enterprise auth, extensible interfaces and contracts, you quickly get desperate and go
            back to good old Laravel.
          </p>
        </div>
      </div>
      <p class='letter__key'>
        That's exactly why I built NetScript. I wanted a clean, opinionated, batteries-included
        framework that ships everything you need and lets you build almost anything in a
        standardized way.
      </p>
      <div class='sec__head why__end'>
        <div class='letter'>
          <p>
            Then came AI, and unmaintainable software with it. Leave a model too much room to vibe
            code and it will take every turn it can to reach its destination. Even a frontier LLM
            invents architecture patterns that no one else understands and, most importantly, that
            no one wants to touch.
          </p>
          <p>
            I love to code, and I still accept that we should not handwrite all of it anymore. But
            I'm 100% confident that we should be able to UNDERSTAND and REVIEW what AI produces. I
            tried all the harnesses and skills you can imagine. The only way I found is to give AI a
            truly bounded framework, built for humans AND for AI agents.
          </p>
          <p>
            We should not abandon the decades of learning in frontend, backend, architecture,
            infrastructure, type safety, SOLID and scalability.
          </p>
        </div>
        <p class='letter__by'>
          Eric
          <span>Creator of NetScript</span>
        </p>
      </div>
    </section>
  );
}
