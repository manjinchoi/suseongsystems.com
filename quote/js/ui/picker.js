// Placeholder of the item picker and of the catalogue registration (the cost unit replaces this file).
import { html } from '../vendor/ui.js';
import { registerDialog } from './state.js';
import { closeDialog } from './actions.js';
import { Button, Dialog } from './widgets.js';

/** A dialog that only says the screen is not ready yet. */
function placeholder(title) {
  return function Placeholder() {
    const footer = html`<${Button} onClick=${closeDialog}>닫기<//>`;
    return html`
      <${Dialog} title=${title} onClose=${closeDialog} footer=${footer}>
        <p>준비 중입니다</p>
      <//>`;
  };
}

registerDialog('picker', placeholder('품목 불러오기'));
registerDialog('register', placeholder('단가표에 등록'));
