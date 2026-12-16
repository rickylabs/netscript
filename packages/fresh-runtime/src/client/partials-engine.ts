// Adapted from @frsh/fresh dist/client/partials.js. See THIRD_PARTY_NOTICES.md.
import { applyPartial } from './partials-dom.ts';
import { enabled, fetchPartial, prefetch } from './partials-prefetch.ts';
import type { Slots } from './slot.ts';

interface Intent {
  url: string;
  region: boolean;
  command?: { form: HTMLFormElement; method: string; body: FormData };
  claim?: boolean;
}
type Position = { left: number; top: number };

function submission(form: HTMLFormElement, state: string) {
  form.dataset.freshState = state;
  form.dispatchEvent(new CustomEvent('fresh:submission', { bubbles: true, detail: { state } }));
}

function local(path: string, base = document.baseURI): URL | undefined {
  const url = URL.parse(path, base);
  if (!url || !['http:', 'https:'].includes(url.protocol)) return;
  if (url.origin === location.origin && !url.username && !url.password) return url;
  return undefined;
}

/** One document owns the requests, scroll positions, speculative read and listeners. */
export function installPartials(slots: Slots, signal: AbortSignal): void {
  const nav = globalThis.navigation;
  if (!nav) return;
  let generation = 0;
  let pageGeneration = 0;
  const latest = new Map<string, number>();
  const regions = new Map<string, AbortController>();
  const reads = new Set<AbortController>();
  const submitting = new WeakSet<HTMLFormElement>();
  const positions = new Map<string, { position: Position; url?: string; region: boolean }>();
  const pending = prefetch(signal, () => generation);

  async function run(intent: Intent): Promise<'applied' | 'missing' | 'stale'> {
    const { url, command, region } = intent;
    const claimed = intent.claim ? pending.claim(url) : undefined;
    pending.clear();
    const id = ++generation;
    const targets = new Set<string>();
    const read = new AbortController();
    if (!region) {
      pageGeneration = id;
      for (const controller of reads) controller.abort();
      latest.clear();
    }
    if (!command) reads.add(read);
    const lifetime = AbortSignal.any([read.signal, signal]);
    const current = (names: string[]) =>
      !lifetime.aborted && id >= pageGeneration &&
      names.every((name) => (latest.get(name) ?? 0) <= id);
    const headers = new Headers();
    let terminal = 'uncertain';
    try {
      if (command) {
        const key = command.body.get('__submission_id__') ?? command.body.get('submissionId');
        if (typeof key === 'string' && key) headers.set('Idempotency-Key', key);
        submitting.add(command.form);
        submission(command.form, 'pending');
      }
      const preloaded = await claimed;
      if (!preloaded && lifetime.aborted) return 'stale';
      const response = preloaded ?? await fetchPartial(url, {
        signal: lifetime,
        method: command?.method ?? 'GET',
        body: command?.body,
        headers,
        redirect: command ? 'error' : 'follow',
      });
      // A write may already have committed. Consume even an obsolete reply to EOF,
      // then fence it again after loading any island modules.
      const html = await response.text();
      if (!current([])) {
        if (!signal.aborted) terminal = 'superseded';
        return 'stale';
      }
      // Browser Fetch hides Location on manual redirects. Following them would
      // replay unsafe methods on 307/308. Only a successful explicit handoff
      // from the partial endpoint can initiate a separate document GET.
      const redirect = response.headers.get('Fresh-Redirect');
      if (command && response.status === 204 && redirect) {
        const destination = local(redirect, response.url);
        if (!destination) return 'missing';
        // A document redirect conflicts with every intervening navigation.
        if (id !== generation || !command.form.isConnected) {
          terminal = 'superseded';
          return 'stale';
        }
        location.assign(destination.href);
        terminal = 'complete';
        return 'applied';
      }
      if (!response.headers.get('content-type')?.toLowerCase().startsWith('text/html')) {
        return 'missing';
      }
      const result = await applyPartial(html, slots, lifetime, (names) => {
        if (!current(names)) return false;
        // The source may be a toolbar shared by unrelated targets. Only the
        // response boundaries identify the set whose generations conflict.
        for (const name of names) {
          if (targets.has(name)) continue;
          targets.add(name);
          regions.get(name)?.abort();
          latest.set(name, id);
          if (!command) regions.set(name, read);
        }
        return true;
      }, response.ok ? undefined : command?.form);
      if (result === 'applied') terminal = response.ok ? 'complete' : 'invalid';
      else if (result === 'stale' && !signal.aborted) terminal = 'superseded';
      return result;
    } catch (error) {
      if (!command && !lifetime.aborted) {
        document.dispatchEvent(new CustomEvent('fresh:navigation-error', { detail: error }));
      }
      return 'stale';
    } finally {
      reads.delete(read);
      for (const name of targets) if (regions.get(name) === read) regions.delete(name);
      if (command) {
        submitting.delete(command.form);
        submission(command.form, terminal);
      }
    }
  }

  function submit(event: SubmitEvent) {
    const form = event.target;
    if (event.defaultPrevented || !(form instanceof HTMLFormElement)) return;
    const source = event.submitter ?? form;
    if (!enabled(source.closest('[f-client-nav]') ? source : form)) return;
    const method = (source.getAttribute('formmethod') ?? form.getAttribute('method') ?? 'GET')
      .toUpperCase();
    const override = source.getAttribute('f-partial') ?? form.getAttribute('f-partial');
    const target = source.getAttribute('formtarget') ?? form.getAttribute('target');
    if (target && target !== '_self' || !override && method === 'GET') return;
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return;
    const path = source.getAttribute('formaction') ?? form.getAttribute('action');
    const action = local(path || location.href);
    if (!action) return;
    const url = override ? local(override) : action;
    if (!url) return;
    event.preventDefault();
    if (submitting.has(form)) return;
    const body = new FormData(form, event.submitter);
    if (method === 'GET') {
      // Replace only submitted keys, then append every successful control in order.
      for (const key of new Set(body.keys())) url.searchParams.delete(key);
      for (const [name, value] of body) {
        url.searchParams.append(name, typeof value === 'string' ? value : value.name);
      }
      void run({ url: url.href, region: true });
    } else {
      void run({ url: url.href, region: true, command: { form, method, body } });
    }
  }

  function navigate(event: NavigateEvent) {
    if (
      !event.canIntercept || event.defaultPrevented || event.downloadRequest !== null ||
      event.hashChange ||
      event.navigationType === 'reload' || event.formData
    ) return;
    const source = event.sourceElement ?? undefined;
    const traverse = event.navigationType === 'traverse';
    if (traverse ? !event.destination.sameDocument : !source || !enabled(source)) return;
    const previous = nav.currentEntry;
    const here = { left: scrollX, top: scrollY };
    const dest = local(event.destination.url);
    if (!dest || !previous) return;
    const saved = traverse ? positions.get(event.destination.key) : undefined;
    // An island may use pushState for its own tabs. Leave either direction of
    // that traversal to the browser, even when the other entry is a Fresh page.
    if (traverse && (!saved || !positions.has(previous.key))) return;
    const override = source?.closest('[f-partial]')?.getAttribute('f-partial');
    const url = override ? local(override)?.href : saved?.url ?? dest.href;
    if (!url) return;
    const region = !!override || !!saved?.region;
    const keep = region || source?.closest('[f-no-scroll]');
    const key = previous.key;
    if (!positions.has(key)) {
      previous.addEventListener('dispose', () => positions.delete(key), { once: true, signal });
    }
    positions.set(key, { region: false, ...positions.get(key), position: here });
    const position = saved?.position ?? (keep ? here : { left: 0, top: 0 });
    event.intercept({
      scroll: 'manual',
      focusReset: 'manual',
      async handler() {
        const entry = nav.currentEntry;
        if (!entry) return;
        if (!positions.has(entry.key)) {
          const key = entry.key;
          entry.addEventListener('dispose', () => positions.delete(key), { once: true, signal });
        }
        positions.set(entry.key, { url, region, position });
        const result = await run({
          url,
          region,
          claim: !traverse && source instanceof HTMLAnchorElement &&
            source.getAttribute('f-intent') === 'prefetch',
        });
        if (signal.aborted || nav.currentEntry?.key !== entry.key) return;
        if (result === 'missing' && !region) location.reload();
        if (result === 'applied') scrollTo({ ...position, behavior: 'instant' });
      },
    });
  }

  document.addEventListener('submit', submit, { signal });
  nav.addEventListener('navigate', navigate, { signal });
}
