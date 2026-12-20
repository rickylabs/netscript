import type { VNode } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Badge } from './badge.tsx';

/** An island of the package that uses the same component. */
export default function BadgeIsland(): VNode {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return <Badge id='island-badge'>{ready ? 'In an island' : 'On the server'}</Badge>;
}
