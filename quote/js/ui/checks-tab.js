// Placeholder of the checks tab and of the finalize dialog (the review unit replaces this file).
import { html } from '../vendor/ui.js';
import { registerDialog } from './state.js';
import { closeDialog } from './actions.js';
import { Button, Dialog } from './widgets.js';

/**
 * The tab "점검" of the editor (placeholder).
 * @returns {any}
 */
export function ChecksTab() {
  return html`
    <section class="ed-stub" aria-label="점검">
      <h3 class="ed-stub__title">점검</h3>
      <p class="ui-small ui-muted">준비 중입니다</p>
    </section>`;
}

/** The finalize dialog (placeholder). */
function FinalizeDialog() {
  const footer = html`<${Button} onClick=${closeDialog}>닫기<//>`;
  return html`
    <${Dialog} title="확정" onClose=${closeDialog} footer=${footer}>
      <p>준비 중입니다</p>
    <//>`;
}

registerDialog('finalize', FinalizeDialog);
