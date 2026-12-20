import { mount } from './engine.ts';
import { advance, send, start } from './stream.model.ts';
import { streamView } from './stream.view.ts';

mount(document.getElementById('stream')!, { start, send, advance }, streamView);
