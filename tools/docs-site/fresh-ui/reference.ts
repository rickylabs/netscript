import { reference } from './component-frame.ts';

const frame = document.querySelector<HTMLIFrameElement>('[data-component-preview]');
if (frame) reference(frame);
