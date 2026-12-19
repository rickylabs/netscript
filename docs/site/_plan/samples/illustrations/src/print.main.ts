import { mount } from './engine.ts';
import { advance, send, start } from './print.model.ts';
import { printView } from './print.view.ts';

mount(document.getElementById('print')!, { start, send, advance }, printView);
