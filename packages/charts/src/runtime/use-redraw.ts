import { useReducer } from 'preact/hooks';

/** A function that renders the component again. It stays the same for each render. */
export function useRedraw(): () => void {
  return useReducer((count: number, _: void) => count + 1, 0)[1] as () => void;
}
