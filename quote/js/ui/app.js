// The frame of the app: the top bar, the screen of the current phase (start, first setup, work screens or the
// phone screen), the open dialog and the messages at the bottom.
import { html } from '../vendor/ui.js';
import { getDialog, registerDialog, useStore } from './state.js';
import { closeDialog, dismissToast, showDialog } from './actions.js';
import { Button, Dialog, Toasts } from './widgets.js';
import { StartScreen } from './start.js';
import { SetupWizard } from './setup.js';
import { QuoteList } from './list.js';
import { Editor } from './editor.js';
import { PhoneApp } from './phone.js';
import './settings.js';

/**
 * A yes/no question (registered as 'confirm'). With `danger` the confirming button is drawn red and the focus
 * starts on the cancelling one.
 * @param {object} props
 * @param {string} props.title
 * @param {*} props.text
 * @param {string} [props.confirmLabel='확인']
 * @param {string} [props.cancelLabel='취소']
 * @param {boolean} [props.danger]
 * @param {() => void} [props.onConfirm]  called after the dialog has closed
 * @returns {any}
 */
function ConfirmDialog({ title, text, confirmLabel = '확인', cancelLabel = '취소', danger = false, onConfirm }) {
  const confirm = () => {
    closeDialog();
    if (onConfirm) onConfirm();
  };
  const footer = html`
    <${Button} autoFocus=${danger} onClick=${closeDialog}>${cancelLabel}<//>
    <${Button} kind=${danger ? 'danger' : 'primary'} onClick=${confirm}>${confirmLabel}<//>`;
  return html`
    <${Dialog} title=${title} onClose=${closeDialog} footer=${footer}>
      <p>${text}</p>
    <//>`;
}

registerDialog('confirm', ConfirmDialog);

function folderLine(mode, dirName) {
  return mode === 'files' ? '파일로 열기 모드' : `작업 폴더 · ${dirName} · 연결됨`;
}

/** The dark bar on top of the first setup and the work screens. */
function TopBar({ phase, mode, dirName, userName }) {
  // The work screens have no heading of their own; the first setup has its h1 on the card.
  const title = phase === 'main'
    ? html`<h1 class="app-bar__title">견적 작성</h1>`
    : html`<span class="app-bar__title">견적 작성</span>`;
  return html`
    <header class="app-bar">
      <img class="app-bar__logo" src="/favicon.svg" alt="" width="24" height="24" />
      ${title}
      <span class="app-bar__folder">${folderLine(mode, dirName)}</span>
      <span class="ui-spacer"></span>
      ${userName && html`<span class="app-bar__user">${userName}</span>`}
      ${phase === 'main' && html`<${Button} kind="ghost" size="sm" onClick=${() => showDialog('settings')}>설정<//>`}
    </header>`;
}

/** Renders the open dialog through the registry. */
function DialogHost() {
  const dialog = useStore((s) => s.dialog);
  const Component = dialog ? getDialog(dialog.name) : undefined;
  if (!Component) return null;
  return html`<${Component} key=${dialog.id} ...${dialog.props} />`;
}

function ToastHost() {
  const items = useStore((s) => s.toasts);
  return html`<${Toasts} items=${items} onDismiss=${dismissToast} />`;
}

/**
 * The whole app. Phases: `start` → StartScreen; `setup` → SetupWizard (or the unreadable-settings notice);
 * `main` → the phone screen (single files on a narrow screen) or the two work panes, QuoteList (280 px) and
 * Editor. The work frame is at least 1080 px wide: a narrow PC window scrolls sideways instead of squeezing it.
 * @returns {any}
 */
export function App() {
  const view = useStore((s) => ({
    booting: s.booting, phase: s.phase, mode: s.mode, narrow: s.narrow, dirName: s.dirName, userName: s.userName,
  }));
  let screen;
  if (view.booting) {
    screen = html`<div class="app-boot" aria-busy="true"></div>`;
  } else if (view.phase === 'start') {
    screen = html`<${StartScreen} />`;
  } else if (view.phase === 'setup') {
    screen = html`
      <div class="app-root">
        <${TopBar} ...${view} />
        <${SetupWizard} />
      </div>`;
  } else if (view.mode === 'files' && view.narrow) {
    screen = html`<${PhoneApp} />`;
  } else {
    screen = html`
      <div class="app-root is-main">
        <${TopBar} ...${view} />
        <div class="app-main">
          <div class="app-pane app-pane--list"><${QuoteList} /></div>
          <div class="app-pane app-pane--editor"><${Editor} /></div>
        </div>
      </div>`;
  }
  return html`${screen}<${DialogHost} /><${ToastHost} />`;
}
