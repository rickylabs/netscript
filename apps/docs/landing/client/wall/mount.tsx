/**
 * The entry of the wall. It is a bundle of its own, because the app splits its charts between the
 * benchmark page and this one otherwise. The chapter loads it when the reader comes near.
 */
import { render } from 'preact';
import { Wall, type WallProps } from './parts.tsx';

export type DrawWall = (root: ShadowRoot, props: WallProps) => void;

export const draw: DrawWall = (root, props) => render(<Wall {...props} />, root);
