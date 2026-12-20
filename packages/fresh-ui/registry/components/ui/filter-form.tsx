import type { FormHTMLAttributes, HTMLAttributes, TargetedSubmitEvent, VNode } from 'preact';
import { useId } from 'preact/hooks';
import { Icon } from '@netscript/fresh-ui/primitives';
import { cn } from '../../lib/cn.ts';
import type { Renderable } from '../../lib/public-types.ts';
import { Badge } from './badge.tsx';
import { Button } from './button.tsx';
import { IconButton } from './icon-button.tsx';

interface FilterFormProps
  extends Omit<FormHTMLAttributes<HTMLFormElement>, 'class' | 'children' | 'role' | 'title'> {
  /** `FilterForm.Body` with the fields, then `FilterForm.Actions`. */
  children: Renderable;
  class?: string;
  action?: string;
  method?: string;
  id?: string;
  ['f-client-nav']?: boolean;
  /**
   * `inline` puts the fields in one row above a list, `stacked` in a column beside it. On a phone
   * both fold into a sheet behind a button, and sending the form closes the sheet. Without a layout,
   * the form is a plain card.
   */
  layout?: 'inline' | 'stacked';
  /** With `layout`: the form in a card, or directly on the page. */
  variant?: 'card' | 'plain';
  /** With `layout`: heading of the filters, also the text of the button on a phone. */
  title?: string;
  /** With `layout`: a search field that stays visible on a phone. */
  search?: Renderable;
  /** With `layout`: `FilterForm.Active` with the filters in use. It stays visible on a phone. */
  active?: Renderable;
  /** With `layout`: number of filters in use, on the button of a phone. */
  count?: number;
  /** With `layout`: name of the button that closes the sheet on a phone. */
  closeLabel?: string;
}

interface FilterFormSectionProps
  extends Omit<HTMLAttributes<HTMLDivElement>, 'class' | 'children'> {
  children: Renderable;
  class?: string;
}

interface FilterFormActiveProps extends FilterFormSectionProps {
  /** Address of the list without filters. */
  clearHref?: string;
  clearLabel?: string;
}

type FilterFormChipProps =
  & {
    /** The filter in use, such as `Status: Paid`. */
    label: string;
    /** Name of the action, before the label. */
    removeLabel?: string;
    class?: string;
  }
  & (
    | {
      /** Address of the list without this filter. */
      href: string;
      onRemove?: never;
    }
    | {
      href?: never;
      /** Removes the filter in the browser. */
      onRemove: () => void;
    }
  );

type FilterFormComponent = ((props: FilterFormProps) => VNode) & {
  Body: (props: FilterFormSectionProps) => VNode;
  Actions: (props: FilterFormSectionProps) => VNode;
  Active: (props: FilterFormActiveProps) => VNode;
  Chip: (props: FilterFormChipProps) => VNode;
};

function FilterFormRoot(props: FilterFormProps): VNode {
  if (props.layout) return <FilterFormLayout {...props} />;
  const {
    children,
    class: className,
    layout: _layout,
    variant: _variant,
    title: _title,
    search: _search,
    active: _active,
    count: _count,
    closeLabel: _closeLabel,
    ...native
  } = props;
  return (
    <form
      {...native}
      class={cn('ns-card', className)}
      data-part='root'
      data-scope='filter-form'
    >
      {children}
    </form>
  );
}

function FilterFormLayout({
  children,
  class: className,
  layout,
  variant = 'card',
  title = 'Filters',
  search,
  active,
  count = 0,
  closeLabel = 'Close filters',
  onSubmit,
  ...props
}: FilterFormProps): VNode {
  const ownId = useId();
  const panel = `${props.id ?? ownId}-panel`;
  const heading = `${panel}-title`;
  const submit = (event: TargetedSubmitEvent<HTMLFormElement>) => {
    onSubmit?.(event);
    event.currentTarget.querySelector<HTMLElement>('[data-part="panel"]:popover-open')
      ?.hidePopover();
  };
  return (
    <form
      aria-labelledby={props['aria-label'] ? undefined : heading}
      {...props}
      onSubmit={submit}
      class={cn('ns-filter-form', variant === 'card' && 'ns-card', className)}
      data-part='root'
      data-scope='filter-form'
      data-layout={layout}
      data-variant={variant}
    >
      <h2 id={heading} data-part='title' data-scope='filter-form'>{title}</h2>
      {search
        ? (
          <div class='ns-filter-form__search' data-part='search' data-scope='filter-form'>
            {search}
          </div>
        )
        : null}
      <Button
        class='ns-filter-form__toggle'
        type='button'
        variant='outline'
        popovertarget={panel}
        icon={count > 0 && <Badge dot={false}>{count}</Badge>}
        iconPosition='right'
      >
        {title}
      </Button>
      {/* On a wide screen the panel is a part of the page, on a phone it is a sheet. */}
      <div
        id={panel}
        class='ns-filter-form__panel'
        popover='auto'
        role='group'
        aria-labelledby={heading}
        data-part='panel'
        data-scope='filter-form'
      >
        <div class='ns-filter-form__header' data-part='header' data-scope='filter-form'>
          <span aria-hidden='true'>{title}</span>
          <IconButton
            variant='ghost'
            label={closeLabel}
            icon={<Icon name='x' />}
            popovertarget={panel}
            popovertargetaction='hide'
          />
        </div>
        {children}
      </div>
      {active}
    </form>
  );
}

function FilterFormBody({ children, class: className, ...props }: FilterFormSectionProps): VNode {
  return (
    <div
      {...props}
      class={cn('ns-card__body ns-filter-form__body', className)}
      data-part='body'
      data-scope='filter-form'
    >
      {children}
    </div>
  );
}

function FilterFormActions(
  { children, class: className, ...props }: FilterFormSectionProps,
): VNode {
  return (
    <div
      {...props}
      class={cn('ns-filter-form__actions', className)}
      data-part='actions'
      data-scope='filter-form'
    >
      {children}
    </div>
  );
}

function FilterFormActive(
  { children, clearHref, clearLabel = 'Clear all', class: className, ...props }:
    FilterFormActiveProps,
): VNode {
  return (
    <div
      {...props}
      class={cn('ns-filter-form__active', className)}
      data-part='active'
      data-scope='filter-form'
    >
      {children}
      {clearHref ? <a href={clearHref} class='ns-filter-form__clear'>{clearLabel}</a> : null}
    </div>
  );
}

function FilterFormChip(
  { label, href, onRemove, removeLabel = 'Remove filter', class: className }: FilterFormChipProps,
): VNode {
  const shared = {
    class: cn('ns-filter-form__chip', className),
    'aria-label': `${removeLabel}: ${label}`,
    'data-part': 'chip',
    'data-scope': 'filter-form',
  };
  const badge = (
    <Badge>
      {label}
      <Icon name='x' size={12} />
    </Badge>
  );
  return href !== undefined
    ? <a {...shared} href={href}>{badge}</a>
    : <button {...shared} type='button' onClick={onRemove}>{badge}</button>;
}

/**
 * Filters of a list, as a form.
 * @example
 * ```tsx
 * <FilterForm
 *   layout='stacked'
 *   action='/products'
 *   search={<Input type='search' name='search' aria-label='Search products' />}
 *   count={1}
 *   active={
 *     <FilterForm.Active clearHref='/products'>
 *       <FilterForm.Chip label='In stock' href='/products?sort=name' />
 *     </FilterForm.Active>
 *   }
 * >
 *   <FilterForm.Body>
 *     <Checkbox name='available' value='yes' defaultChecked>In stock</Checkbox>
 *   </FilterForm.Body>
 *   <FilterForm.Actions>
 *     <Button type='submit'>Apply</Button>
 *   </FilterForm.Actions>
 * </FilterForm>
 * ```
 */
export const FilterForm: FilterFormComponent = Object.assign(FilterFormRoot, {
  Body: FilterFormBody,
  Actions: FilterFormActions,
  Active: FilterFormActive,
  Chip: FilterFormChip,
});
