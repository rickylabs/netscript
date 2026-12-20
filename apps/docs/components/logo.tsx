import type { VNode } from 'preact';

const SIDES =
  'M0.75 4.75L3.75 1.75V27.75L0.75 30.75V4.75ZM22 4.75L25 1.75V12.5L22 9.5V4.75ZM11.75 14.75L26 29H29.5L26.5 32H22L11.75 21.75V14.75ZM5 29H8.25L5.25 32H2L5 29Z';
const FACE = 'M5.5 0H10L26.75 16.75V0H31.25V27.25H26.75L10 10.5V27.25H5.5V0Z';

/** The NetScript mark with the name beside it, in the colours of the theme. */
export function Logo(): VNode {
  return (
    <span class='docs-logo' aria-hidden='true'>
      <Mark />netscript
    </span>
  );
}

/** The mark alone, which closes the page in the footer. */
export function Mark(): VNode {
  return (
    <svg class='docs-mark' viewBox='0 0 32 32' aria-hidden='true'>
      <path class='docs-mark__sides' d={SIDES} />
      <path d={FACE} />
    </svg>
  );
}
