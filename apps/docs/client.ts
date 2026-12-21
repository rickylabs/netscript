import './assets/fonts.css';
import '@registry/theme/presets/netscript.css';
// A component needs its styles and, if the theme has one, the file with the same name in
// `@registry/styles/netscript/`, in this order.
import '@registry/components/ui/surface-styles.css';
import '@registry/components/ui/card.css';
import '@registry/components/ui/alert-styles.css';
import '@registry/components/ui/alert.css';
import '@registry/components/ui/sheet.css';
import '@registry/styles/netscript/surface-styles.css';
import '@registry/styles/netscript/card.css';
import '@registry/styles/netscript/sheet-styles.css';
import './assets/docs.css';
import './assets/frame.css';
import './assets/header.css';
import './assets/article.css';
import './assets/code.css';
import './assets/print.css';
import './client/choices.ts';
import './client/code.ts';
import './client/home.ts';
import './client/current-section.ts';
import './client/guide-filter.ts';
import './client/sheets.ts';
import './client/theme.ts';
import './client/open-search.ts';
import { reference } from '../../tools/docs-site/fresh-ui/component-frame.ts';
const example = document.querySelector<HTMLIFrameElement>('[data-example]');
if (example) reference(example);
