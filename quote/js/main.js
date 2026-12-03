// Entry point: starts the app in #app.
import { html, render } from './vendor/ui.js';
import { App } from './ui/app.js';
import { store } from './ui/state.js';
import * as actions from './ui/actions.js';

// Browser checks set this object before the page loads (see tools/quote/e2e/lib.cjs); nothing is exposed otherwise.
const testHook = globalThis.__SS_QUOTE_TEST__;
if (testHook && typeof testHook === 'object') testHook.app = { store, actions };

render(html`<${App} />`, document.getElementById('app'));
actions.boot();
