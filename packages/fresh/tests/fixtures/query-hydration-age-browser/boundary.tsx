import { useEffect, useState } from 'preact/hooks';
import {
  type DehydratedState,
  HydrationBoundary,
  QueryIsland,
  useQuery,
  useQueryClient,
} from '@netscript/fresh/query';

function Snapshot({ step }: { step: number }): object {
  const client = useQueryClient();
  const query = useQuery<Date>({ queryKey: ['at'], queryFn: () => new Date(0), enabled: false });
  const [first] = useState(() => client.getQueryData<Date>(['at'])?.getTime());
  const [mutations, setMutations] = useState(0);
  useEffect(() => {
    const cache = client.getMutationCache();
    const update = () => setMutations(cache.getAll().length);
    update();
    return cache.subscribe(update);
  }, [client]);
  return (
    <output data-step={step} data-first={first} data-mutations={mutations}>
      {query.data?.getTime()}
    </output>
  );
}

/** Exercise the script-to-props transition inside a Fresh island. */
export default function BoundaryFixture({ state }: { state: DehydratedState }): object {
  const [step, setStep] = useState(0);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return (
    <QueryIsland>
      <HydrationBoundary state={step === 0 && typeof document !== 'undefined' ? undefined : state}>
        <Snapshot step={step} />
      </HydrationBoundary>
      <button type='button' disabled={!ready} onClick={() => setStep((previous) => previous + 1)}>
        Apply properties
      </button>
    </QueryIsland>
  );
}
