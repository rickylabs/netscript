/**
 * @component ProductCard
 * @layer 2
 * @depends theme-seed, cn
 * @description Picture, name and price of a product in one link.
 */
import type { AnchorHTMLAttributes, HTMLAttributes, VNode } from 'preact';
import { cn } from '../../lib/cn.ts';
import type { Renderable } from '../../lib/public-types.ts';

/** The picture of a product in its frame. */
export interface ProductPictureProps
  extends Omit<HTMLAttributes<HTMLSpanElement>, 'class' | 'children'> {
  /** Address of the picture. Without one, the frame stays empty. */
  src?: string | null;
  /** Describes the picture. Leave it empty next to the name of the product. */
  alt?: string;
  /** Loads the picture at once. Use it for pictures that are visible without scrolling. */
  eager?: boolean;
  class?: string;
}

/** A product that leads to its page. */
export interface ProductCardProps
  extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'class' | 'children' | 'name' | 'role'> {
  /** Address of the product. The whole card is this link. */
  href: string;
  name: Renderable;
  /** The price, usually a `Price`. */
  price?: Renderable;
  /** One quiet line, such as the variants or `Sold out`. */
  detail?: Renderable;
  /** Address of the picture. */
  image?: string | null;
  /** Loads the picture at once. Use it for cards that are visible without scrolling. */
  eager?: boolean;
  class?: string;
}

type ProductCardComponent = ((props: ProductCardProps) => VNode) & {
  Picture: (props: ProductPictureProps) => VNode;
};

function ProductPicture(
  { src, alt = '', eager = false, class: className, ...props }: ProductPictureProps,
): VNode {
  return (
    <span
      {...props}
      class={cn('ns-product-picture', className)}
      data-scope='product-card'
      data-part='picture'
      data-empty={src ? undefined : 'true'}
    >
      {src && (
        <img
          src={src}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          data-scope='product-card'
          data-part='image'
        />
      )}
    </span>
  );
}

function ProductCardRoot(
  { name, price, detail, image, eager = false, class: className, ...props }: ProductCardProps,
): VNode {
  return (
    <a
      {...props}
      class={cn('ns-product-card', className)}
      data-scope='product-card'
      data-part='root'
    >
      <ProductPicture src={image} eager={eager} />
      <span class='ns-product-card__body' data-scope='product-card' data-part='body'>
        <span data-scope='product-card' data-part='name'>{name}</span>
        {price ? <span data-scope='product-card' data-part='price'>{price}</span> : null}
        {detail ? <span data-scope='product-card' data-part='detail'>{detail}</span> : null}
      </span>
    </a>
  );
}

/**
 * Render a product. `ProductCard.Picture` is the same picture for a cart or an order.
 * @example
 * ```tsx
 * <ProductCard
 *   href='/products/halo-pendant-light'
 *   image='/pictures/halo-pendant-light.svg'
 *   name='Halo pendant light'
 *   price={<Price amount={22900} currency='USD' from />}
 *   detail='30 cm, 45 cm'
 * />
 * ```
 */
export const ProductCard: ProductCardComponent = Object.assign(ProductCardRoot, {
  Picture: ProductPicture,
});
