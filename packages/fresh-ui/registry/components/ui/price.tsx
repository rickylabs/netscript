/**
 * @component Price
 * @layer 2
 * @depends theme-seed, cn
 * @description Amount of money in the format of a language, as one amount, a lowest amount or a range.
 */
import type { HTMLAttributes, VNode } from 'preact';
import { cn } from '../../lib/cn.ts';

/** An amount with its currency. */
export interface PriceProps extends Omit<HTMLAttributes<HTMLSpanElement>, 'class' | 'children'> {
  /** Amount in the smallest unit of the currency, such as cents. */
  amount: number;
  /** The highest amount of a range, in the same unit. An equal amount shows one price. */
  to?: number;
  /** Currency code, such as `USD`. */
  currency: string;
  /** Language of the visitor, such as `en-US`. Pass the same one on the server and in the browser. */
  locale?: string;
  /** Marks the amount as the lowest one of several. */
  from?: boolean;
  /** Word before a lowest amount. */
  fromLabel?: string;
  class?: string;
}

/**
 * Render a price.
 * @example
 * ```tsx
 * <Price amount={22900} currency='USD' locale='en-US' from />
 * ```
 */
export function Price({
  amount,
  to,
  currency,
  locale,
  from = false,
  fromLabel = 'From',
  class: className,
  ...props
}: PriceProps): VNode {
  const format = new Intl.NumberFormat(locale, { style: 'currency', currency });
  const unit = 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2);
  // An end that is no number would throw.
  const range = to !== undefined && to !== amount && !Number.isNaN(to - amount);
  const text = range ? format.formatRange(amount / unit, to / unit) : format.format(amount / unit);
  return (
    <span
      {...props}
      class={cn('ns-price', className)}
      data-scope='price'
      data-part='root'
      data-range={range ? 'true' : undefined}
    >
      {from && <span data-scope='price' data-part='prefix'>{`${fromLabel} `}</span>}
      <span data-scope='price' data-part='amount'>{text}</span>
    </span>
  );
}
