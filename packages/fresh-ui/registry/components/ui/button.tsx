/**
 * @component Button
 * @layer 2
 * @depends theme-seed
 * @description Button or link for an action, in six variants and four heights, with a loading
 * state.
 */

import type { AnchorHTMLAttributes, ButtonHTMLAttributes, VNode } from 'preact';
import { cn } from '../../lib/cn.ts';
import type { Renderable } from '../../lib/public-types.ts';

interface SharedButtonProps {
  'data-part'?: string;
  'data-scope'?: string;
  'data-size'?: ButtonSize;
  children: Renderable;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  loading?: boolean;
  class?: string;
  icon?: Renderable;
  iconPosition?: 'left' | 'right';
}

type LinkAttributes = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'role'>;

type FreshAnchorNavigationAttributes = LinkAttributes & {
  'f-client-nav'?: boolean;
};

/**
 * Visual variants for the shared button primitive.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive' | 'link';
/**
 * Size variants for the shared button primitive.
 */
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg' | 'icon';
/**
 * Native button `type` values supported by the shared primitive.
 */
export type ButtonElementType = 'button' | 'submit' | 'reset';

type ButtonAsButtonProps =
  & SharedButtonProps
  & Omit<
    ButtonHTMLAttributes<HTMLButtonElement>,
    'children' | 'class' | 'type'
  >
  & {
    type?: ButtonElementType;
    href?: never;
    clientNav?: never;
  };

type ButtonAsLinkProps =
  & SharedButtonProps
  & Omit<LinkAttributes, 'children' | 'class' | 'type'>
  & {
    type: 'link';
    href: string;
    clientNav?: boolean;
  };

type ButtonProps = ButtonAsButtonProps | ButtonAsLinkProps;

/** Blocks activation of a busy or disabled control without stopping event propagation. */
function preventActivation(event: Event): void {
  event.preventDefault();
}

/**
 * Renders a semantic action control as either a button or a link.
 */
export function Button(props: ButtonProps): VNode {
  const {
    children,
    variant = 'primary',
    size = 'md',
    disabled = false,
    loading = false,
    class: className,
    icon,
    iconPosition = 'left',
  } = props;
  const classes = cn('ns-btn', className);
  const leadingIcon = loading
    ? (
      <span
        aria-hidden='true'
        class='ns-spinner ns-btn__spinner'
        data-size='sm'
        data-part='root'
        data-scope='spinner'
      />
    )
    : iconPosition === 'left'
    ? icon
    : undefined;
  const trailingIcon = !loading && iconPosition === 'right' ? icon : undefined;
  const content = (
    <>
      {leadingIcon && (
        <span
          data-part={loading
            ? 'spinner'
            : props['data-scope'] === 'icon-button'
            ? undefined
            : 'icon-start'}
          data-scope={props['data-scope'] ?? 'button'}
          style={{ display: 'contents' }}
        >
          {leadingIcon}
        </span>
      )}
      <span
        data-part={props['data-scope'] === 'icon-button' ? undefined : 'label'}
        data-scope={props['data-scope'] ?? 'button'}
      >
        {children}
      </span>
      {trailingIcon && (
        <span
          data-part='icon-end'
          data-scope={props['data-scope'] ?? 'button'}
          style={{ display: 'contents' }}
        >
          {trailingIcon}
        </span>
      )}
    </>
  );

  // A spread can supply lowercase onclick. Preact 11 registers both spellings
  // independently, so forward only one handler after applying the state guard.
  if (props.type === 'link') {
    const {
      type: _type,
      children: _children,
      variant: _variant,
      size: _size,
      disabled: _disabled,
      loading: _loading,
      class: _className,
      icon: _icon,
      iconPosition: _iconPosition,
      clientNav = true,
      href,
      onClick: onLinkClick,
      onclick: nativeClick,
      ...linkProps
    }: typeof props & { onclick?: typeof props.onClick } = props;
    // An unavailable link has no `href`, so only a caller handler needs the guard. Without one the
    // link carries no handler, and a page that renders on the server can show it.
    const linkClick = onLinkClick ?? nativeClick;
    const freshLinkProps: FreshAnchorNavigationAttributes = {
      ...linkProps,
      'f-client-nav': clientNav,
    };

    return (
      <a
        {...freshLinkProps}
        href={disabled || loading ? undefined : href}
        class={classes}
        data-variant={variant}
        data-size={props['data-size'] ?? size}
        data-state={loading ? 'loading' : disabled ? 'disabled' : 'rest'}
        data-part={props['data-part'] ?? 'root'}
        data-scope={props['data-scope'] ?? 'button'}
        aria-disabled={disabled || loading ? 'true' : linkProps['aria-disabled']}
        aria-busy={loading ? 'true' : undefined}
        onClick={linkClick && (disabled || loading) ? preventActivation : linkClick}
      >
        {content}
      </a>
    );
  }

  const {
    type = 'button',
    children: _children,
    variant: _variant,
    size: _size,
    disabled: _disabled,
    loading: _loading,
    class: _className,
    href: _href,
    icon: _icon,
    iconPosition: _iconPosition,
    clientNav: _clientNav,
    onClick,
    onclick: nativeClick,
    ...buttonProps
  }: typeof props & { onclick?: typeof props.onClick } = props;
  // A busy button stays focusable: native `disabled` would drop focus to <body>. It keeps its
  // `type` so it stays the form's default button: implicit submission (Enter in a text field) fires
  // a click at it, and the canceled click blocks that submission and every repeat activation.
  const busy = loading && !disabled;

  return (
    <button
      {...buttonProps}
      type={type}
      disabled={disabled}
      aria-disabled={busy ? 'true' : buttonProps['aria-disabled']}
      aria-busy={loading ? 'true' : undefined}
      onClick={disabled ? undefined : busy ? preventActivation : onClick ?? nativeClick}
      class={classes}
      data-variant={variant}
      data-size={props['data-size'] ?? size}
      data-state={loading ? 'loading' : disabled ? 'disabled' : 'rest'}
      data-part={props['data-part'] ?? 'root'}
      data-scope={props['data-scope'] ?? 'button'}
    >
      {content}
    </button>
  );
}
