import { Benchmark } from '../components/benchmark.tsx';
import { site } from '../site.ts';
import type { VNode } from 'preact';
export default function Benchmarks(): VNode {
  return <Benchmark baseUrl={site.baseUrl} />;
}
