import { mount } from './engine.ts';
import { advance, send, start } from './workflow.model.ts';
import { workflowView } from './workflow.view.ts';

mount(document.getElementById('workflow')!, { start, send, advance }, workflowView);
