import { dehydrate, QueryClient } from '@tanstack/preact-query';
import type { JSX } from 'preact';
import Stack from 'fixture/app';

export default function Page({ url }: { url: URL }): JSX.Element {
  const client = new QueryClient();
  client.setQueryData(['status'], 'Server data');
  return (
    <>
      <style>
        {`
      body { margin:0 }
      header[data-hydrated] {position:sticky; top:0; opacity:0.98; display:flex; gap:8px; padding:8px}
      dialog {width:320px;height:240px}
      dialog::backdrop {background-color:rgb(10,20,30)}
      #overlay {position:fixed; inset:160px 0 0;opacity:0.99;background:rgb(240,240,240)}
    `}
      </style>
      <Stack
        state={dehydrate(client)}
        host={url.origin}
        proxy={url.searchParams.get('proxy') ?? ''}
      />
    </>
  );
}
