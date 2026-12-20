import type { AnchorHTMLAttributes, HTMLAttributes, VNode } from 'preact';
import { Icon } from '@netscript/fresh-ui/primitives';
import { cn } from '../../lib/cn.ts';
import type { Renderable } from '../../lib/public-types.ts';

interface PaginationSectionProps
  extends Omit<HTMLAttributes<HTMLDivElement>, 'class' | 'children'> {
  children: Renderable;
  class?: string;
}

interface PaginationProps extends PaginationSectionProps {
  variant?: 'numbered' | 'pager';
}

type PaginationComponent = ((props: PaginationProps) => VNode) & {
  Meta: (props: PaginationSectionProps) => VNode;
  Actions: (props: PaginationSectionProps) => VNode;
  Link: (props: PaginationLinkProps) => VNode;
  Previous: (props: PaginationTileProps) => VNode;
  Next: (props: PaginationTileProps) => VNode;
  Ellipsis: (props: HTMLAttributes<HTMLSpanElement>) => VNode;
};

interface PaginationAttributes
  extends
    Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'class' | 'children' | 'href' | 'role' | 'type'> {
  children?: Renderable;
  role?: 'link';
  class?: string;
  current?: boolean;
  disabled?: boolean;
  state?: 'rest' | 'hover' | 'focus' | 'current' | 'disabled';
}

type PaginationTileProps =
  & PaginationAttributes
  & (
    | { href: string }
    | { href?: undefined; disabled: true }
    | { href?: undefined; state: 'disabled' }
  );

/** Enabled destinations require a URL. Disabled keys and tiles may omit it. */
export type PaginationLinkProps = PaginationTileProps & {
  type?: 'page' | 'previous' | 'next';
};

function PaginationRoot(
  { children, class: className, variant = 'numbered', ...props }: PaginationProps,
): VNode {
  return (
    <div
      {...props}
      class={cn('ns-pagination', className)}
      role={props.role ?? 'navigation'}
      aria-label={props['aria-label'] ?? 'Pagination'}
      data-variant={variant}
      data-part='root'
      data-scope='pagination'
    >
      {children}
    </div>
  );
}

/**
 * Takes the place of the caller's handler on an unavailable destination and stops the event.
 * Without a caller handler, the link carries none: it has no `href`, so a click does nothing, and
 * a page that renders on the server can show it.
 */
function cancelClick(event: Event): void {
  event.preventDefault();
  event.stopPropagation();
}

/** Keys and tiles share the same disabled/current native-link policy. */
function PaginationDestination(
  {
    children,
    class: className,
    href,
    type = 'page',
    current = false,
    disabled = false,
    state = 'rest',
    tile = false,
    tabIndex,
    tabindex,
    onClick,
    onclick,
    ...props
  }: PaginationLinkProps & { tile?: boolean; onclick?: PaginationLinkProps['onClick'] },
): VNode {
  const unavailable = disabled || state === 'disabled';
  const active = current || state === 'current';
  const previous = type === 'previous';
  const label = previous ? 'Previous' : type === 'next' ? 'Next' : 'Page';
  const icon = type !== 'page'
    ? (
      <span class='ns-pagination__icon' aria-hidden='true' data-scope='pagination' data-part='icon'>
        <Icon
          name={tile
            ? previous ? 'arrow-left' : 'arrow-right'
            : previous
            ? 'chevron-left'
            : 'chevron-right'}
          size={16}
        />
      </span>
    )
    : null;
  // Consume both native spellings before spreading so SSR emits only one tabindex.
  const attributes = {
    ...props,
    class: cn(tile ? 'ns-pagination__tile' : 'ns-pagination__key', className),
    rel: props.rel ?? (type === 'page' ? undefined : previous ? 'prev' : 'next'),
    'aria-current': active ? 'page' as const : props['aria-current'],
    'data-scope': 'pagination',
    'data-part': tile ? type : 'key',
    'data-type': type,
    'data-state': unavailable ? 'disabled' : active ? 'current' : state,
  };
  const content = tile
    ? (
      <>
        <span class='ns-pagination__direction' data-scope='pagination' data-part='direction'>
          {previous && icon}
          {label}
          {!previous && icon}
        </span>
        <span class='ns-pagination__title' data-scope='pagination' data-part='title'>
          {children}
        </span>
      </>
    )
    : type === 'page'
    ? children ?? label
    : (
      <>
        {previous && icon}
        <span class='ns-pagination__label' data-scope='pagination' data-part='label'>
          {children ?? label}
        </span>
        {!previous && icon}
      </>
    );
  if (unavailable) {
    return (
      <a
        {...attributes}
        role='link'
        tabIndex={-1}
        aria-disabled='true'
        onClick={onClick ?? onclick ? cancelClick : undefined}
      >
        {content}
      </a>
    );
  }
  if (href === undefined) throw new RangeError('Enabled pagination links require href.');
  return (
    <a {...attributes} href={href} tabIndex={tabIndex ?? tabindex} onClick={onClick ?? onclick}>
      {content}
    </a>
  );
}

function PaginationPrevious(props: PaginationTileProps): VNode {
  return <PaginationDestination {...props} type='previous' tile />;
}
function PaginationNext(props: PaginationTileProps): VNode {
  return <PaginationDestination {...props} type='next' tile />;
}
function PaginationEllipsis(
  { class: className, children = '…', ...props }: HTMLAttributes<HTMLSpanElement>,
): VNode {
  return (
    <span
      {...props}
      class={cn('ns-pagination__ellipsis', typeof className === 'string' ? className : undefined)}
      aria-hidden='true'
      data-scope='pagination'
      data-part='ellipsis'
      data-type='ellipsis'
      data-state='rest'
    >
      {children}
    </span>
  );
}

function PaginationMeta({ children, class: className, ...props }: PaginationSectionProps): VNode {
  return (
    <div
      {...props}
      class={cn('ns-pagination__meta', className)}
      data-part='meta'
      data-scope='pagination'
    >
      {children}
    </div>
  );
}

function PaginationActions(
  { children, class: className, ...props }: PaginationSectionProps,
): VNode {
  return (
    <div
      {...props}
      class={cn('ns-cluster', className)}
      data-gap='sm'
      data-part='actions'
      data-scope='pagination'
    >
      {children}
    </div>
  );
}

/**
 * Pagination meta/actions block for list and table navigation.
 */
export const Pagination: PaginationComponent = Object.assign(PaginationRoot, {
  Meta: PaginationMeta,
  Actions: PaginationActions,
  Link: PaginationDestination,
  Previous: PaginationPrevious,
  Next: PaginationNext,
  Ellipsis: PaginationEllipsis,
});
