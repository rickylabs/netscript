import { Icon, type IconProps } from '@netscript/fresh-ui/primitives';
import type { VNode } from 'preact';

export interface ButtonProps {
  readonly text: string;
  readonly primary?: boolean;
  readonly icon?: IconProps['name'];
  /** Without an address, the button is a part of a picture. */
  readonly href?: string;
}

/** A button of the theme. The styles of the registry would double the size of a page. */
export function ButtonLink({ text, primary, icon, href }: ButtonProps): VNode {
  const Element = href === undefined ? 'span' : 'a';
  return (
    <Element class='docs-button docs-raised' data-primary={primary || undefined} href={href}>
      {text}
      {icon && <Icon name={icon} size={18} />}
    </Element>
  );
}
