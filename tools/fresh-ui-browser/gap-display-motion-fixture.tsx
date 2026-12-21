import { Button } from '../../packages/fresh-ui/registry/components/ui/button.tsx';
import { useState } from 'preact/hooks';
import { Carousel } from '../../packages/fresh-ui/registry/components/ui/carousel.tsx';

export function DisplayMotion() {
  const [changes, setChanges] = useState(0), [count, setCount] = useState(3);
  const slides = ['One', 'Two', 'Three'].map((name) => ({
    label: name,
    content: (
      <article
        style={{
          boxSizing: 'border-box',
          blockSize: '100%',
          display: 'grid',
          placeItems: 'center',
          padding: 'var(--ns-card-padding)',
          background: 'var(--ns-muted)',
        }}
      >
        <a href={`#project-${name.toLowerCase()}`}>Project {name}</a>
      </article>
    ),
  }));
  return (
    <>
      <h2>Carousel components</h2>
      <section aria-label='Horizontal carousel' id='carousel-horizontal'>
        <Carousel
          label='Projects'
          slides={slides.slice(0, count)}
          counter
          onIndexChange={() => setChanges((previous) => previous + 1)}
        />
        <output aria-label='Project slide changes'>{changes}</output>
        <Button type='button' onClick={() => setCount(1)}>Keep first project only</Button>
      </section>
      <section aria-label='Vertical carousel' id='carousel-vertical'>
        <Carousel
          label='Vertical projects'
          slides={slides}
          orientation='vertical'
          controls='inside'
          counter
        />
      </section>
      <section aria-label='Empty carousel' id='carousel-empty'>
        <Carousel label='Empty projects' slides={[]} counter />
      </section>
    </>
  );
}
