import { Icon } from '@netscript/fresh-ui/primitives';
import type { VNode } from 'preact';
import type { Site } from '../site.ts';

const MEANING = {
  stable: 'The current release on JSR',
  canary: 'The last build before a release',
  next: 'The release in progress',
} as const;

/** The release channels behind the name of the current one. Every link keeps the page and the section. */
export function Channels(
  { site, rootOnly, place }: { site: Site; rootOnly: boolean; place: 'header' | 'page' | 'menu' },
): VNode {
  return (
    <details
      class='docs-ver'
      data-place={place}
      data-version-switcher={place === 'header' ? '' : undefined}
      data-version-mobile={place === 'header' ? undefined : ''}
      data-current-channel={site.channel}
      data-mount-path={new URL(site.baseUrl).pathname}
      data-versions-url={site.versionsBase + 'versions.json'}
      data-channel-root-only={rootOnly ? '' : undefined}
    >
      <summary
        class='docs-pick'
        aria-label={'Documentation version ' + site.channelLabel}
        title='Switch documentation release channel'
      >
        {site.channel}
        <Icon name='chevron-down' size={18} />
      </summary>
      <nav aria-label='Documentation versions'>
        <ul class='docs-strand'>
          {site.channels.map(({ id, href, mountPath, version }) => (
            <li key={id}>
              <a
                href={href}
                data-channel-link={id}
                data-channel-mount={mountPath}
                aria-current={id === site.channel ? 'true' : undefined}
              >
                <b>{id}</b>
                <span data-channel-version={id}>{version}</span>
                <small>{MEANING[id]}</small>
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </details>
  );
}

/** Which release a page describes, and the way to the stable one. */
export function ReleaseNote(
  { site, rootOnly }: { site: Site; rootOnly: boolean },
): VNode | null {
  const stable = site.channels.find(({ id }) => id === 'stable');
  if (site.channel === 'stable' || !stable) return null;
  return (
    <p
      class='docs-banner'
      role='note'
      data-pagefind-ignore=''
      data-channel-root-only={rootOnly ? '' : undefined}
    >
      These pages describe the <strong>{site.channel}</strong>{' '}
      {site.preview ? 'preview' : 'release'}.{' '}
      <a href={stable.href} data-channel-link='stable' data-channel-mount={stable.mountPath}>
        Read stable
      </a>
    </p>
  );
}
