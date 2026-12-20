import { mount } from './engine.ts';
import { advance, send, start } from './jobs.model.ts';
import { jobsView } from './jobs.view.ts';

mount(document.getElementById('jobs')!, { start, send, advance }, jobsView);
