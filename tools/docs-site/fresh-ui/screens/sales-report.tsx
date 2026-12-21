import { OverTime } from '@netscript/charts/over-time';
import { Share } from '@netscript/charts/share';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Button } from '@app/components/ui/button.tsx';
import { Switch } from '@app/components/ui/switch.tsx';
import { ToolApprovalCard } from '@app/components/ui/tool-approval-card.tsx';
import { DAILY_SALES, INVOICES, OVERDUE } from './sales-data.ts';
import { money } from './shop.ts';

/** The preview keeps the receipt in memory. It never contacts a mail service. */
function Reminders() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  const [selected, select] = useState(0);
  const [link, includeLink] = useState(true);
  const [copy, includeCopy] = useState(false);
  const [sent, setSent] = useState(false);
  const invoice = INVOICES[selected];
  const close = () => dialog.current?.close();
  const submit = () => {
    setSent(true);
    dialog.current?.scrollTo(0, 0);
    requestAnimationFrame(() => dialog.current?.querySelector<HTMLElement>('h2')?.focus());
  };
  return (
    <>
      <div class='shop-due'>
        <span>3 overdue payments</span>
        <strong>{money(OVERDUE)}</strong>
        <span class='shop-sub'>Oldest due 18 Nov</span>
        <Button
          onClick={() => setOpen(true)}
          aria-haspopup='dialog'
        >
          {sent ? 'View receipt' : 'Review payments'}
        </Button>
      </div>
      {open && (
        <dialog
          ref={dialog}
          onClose={() => setOpen(false)}
          aria-labelledby='review-title'
          class='shop-reminders'
          data-scope='dialog'
          data-part='content'
        >
          <h2 id='review-title' tabIndex={-1}>
            {sent ? 'Reminder receipt' : 'Review payments'}
          </h2>
          <p role='status'>
            {sent
              ? 'Three reminders simulated. The invoices remain open.'
              : 'Preview only. No email will be sent.'}
          </p>
          <div class='shop-invoices'>
            <div>
              {!sent && (
                <Share
                  title='Overdue balance'
                  form='ring'
                  data={INVOICES}
                  name='name'
                  value='amount'
                  total={money(OVERDUE)}
                />
              )}
              {INVOICES.map((row, index) =>
                sent
                  ? (
                    <p key={row.number}>
                      <strong>{row.number} · {row.name}</strong>
                      <br />
                      {row.email}
                    </p>
                  )
                  : (
                    <button
                      key={row.number}
                      type='button'
                      aria-pressed={selected === index}
                      onClick={() => select(index)}
                    >
                      <span>
                        {row.name}
                        <small>{row.number} · Due {row.due}</small>
                      </span>
                      <strong>{money(row.amount)}</strong>
                    </button>
                  )
              )}
            </div>
            {sent
              ? (
                <div>
                  <h3>Receipt AC-0182</h3>
                  <p>Approved by Nora Keller</p>
                  <p>Payment link {link ? 'included' : 'omitted'}</p>
                  <p>Copy to sender {copy ? 'on' : 'off'}</p>
                  <Button variant='secondary' onClick={close}>Back to orders</Button>
                </div>
              )
              : (
                <div>
                  <h3>Email preview</h3>
                  <p aria-live='polite'>
                    {invoice.email}
                    <br />Please pay {money(invoice.amount)} for invoice {invoice.number}, due{' '}
                    {invoice.due}.{link && ' A payment link is included.'}
                  </p>
                  <Switch
                    checked={link}
                    onChange={(e) => includeLink(e.currentTarget.checked)}
                  >
                    Include payment link
                  </Switch>
                  <Switch
                    checked={copy}
                    onChange={(e) => includeCopy(e.currentTarget.checked)}
                  >
                    Copy to sender
                  </Switch>
                  <ToolApprovalCard
                    operation='billing.send_reminders'
                    intentId='RQ-0182'
                    summary='Each customer will receive a separate reminder for their invoice.'
                    approveLabel='Simulate 3 emails'
                    rejectLabel='Cancel'
                    onReject={close}
                    onApprove={submit}
                  />
                </div>
              )}
          </div>
        </dialog>
      )}
    </>
  );
}

/** Leave the interactive plot outside the decorative, inert slots of each figure. */
export function SalesReport() {
  return (
    <>
      <div class='shop-daily'>
        <OverTime
          title='Daily sales in USD'
          data={DAILY_SALES}
          x='date'
          y='amount'
          label='Revenue'
          timeZone='UTC'
          format={{
            style: 'currency',
            currency: 'USD',
            maximumFractionDigits: 0,
          }}
        />
      </div>
      <Reminders />
    </>
  );
}
