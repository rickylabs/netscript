import { Pagination } from '@app/components/ui/pagination.tsx';

/** Page numbers below a table. */
export function Pages(
  { label, meta, href, last }: { label: string; meta: string; href: string; last: number },
) {
  return (
    <Pagination aria-label={label}>
      <Pagination.Meta>{meta}</Pagination.Meta>
      <Pagination.Actions>
        <Pagination.Link type='previous' disabled>
          <span class='shop-long'>Previous</span>
        </Pagination.Link>
        {[1, 2, 3].filter((page) => page <= last).map((page) => (
          <Pagination.Link key={page} href={href} current={page === 1}>{page}</Pagination.Link>
        ))}
        {last > 4 && <Pagination.Ellipsis />}
        {last > 3 && <Pagination.Link href={href}>{last}</Pagination.Link>}
        <Pagination.Link type='next' href={href} disabled={last < 2}>
          <span class='shop-long'>Next</span>
        </Pagination.Link>
      </Pagination.Actions>
    </Pagination>
  );
}
