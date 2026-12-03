// Placeholder of the import dialog (the import unit replaces this file).
import { html } from '../vendor/ui.js';
import { registerDialog } from './state.js';
import { closeDialog } from './actions.js';
import { Button, Dialog } from './widgets.js';

/** The dialog "엑셀 가져오기" (placeholder). */
function ImportDialog() {
  const footer = html`<${Button} onClick=${closeDialog}>닫기<//>`;
  return html`
    <${Dialog} title="엑셀 가져오기" onClose=${closeDialog} footer=${footer}>
      <p>준비 중입니다</p>
    <//>`;
}

registerDialog('import', ImportDialog);
