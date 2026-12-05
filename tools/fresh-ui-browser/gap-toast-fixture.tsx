import { useState } from 'preact/hooks';
import Toast from '../../packages/fresh-ui/registry/islands/Toast.tsx';

/** Mounts and unmounts the real Toast island on demand; its own countdown never fires in a test. */
export function Toasts() {
  const [mounted, setMounted] = useState(false), [shown, setShown] = useState(0);
  return (
    <section aria-label='Toast lifecycle' id='toast'>
      <h2>Toast lifecycle</h2>
      <button
        type='button'
        onClick={() => {
          setShown(shown + 1);
          setMounted(true);
        }}
      >
        Show toast
      </button>
      <button type='button' onClick={() => setMounted(false)}>Unmount toast</button>
      {mounted && (
        <Toast
          message={`Saved revision ${shown}.`}
          title='Saved'
          type='success'
          duration={600000}
          cleanUrl={`${location.pathname}${location.search}`}
        />
      )}
    </section>
  );
}
