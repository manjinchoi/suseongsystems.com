// The start screen: who is working, and where the quotes are kept (the shared work folder, or single files).
import { html, useRef, useState } from '../vendor/ui.js';
import { useStore } from './state.js';
import { allowFolder, connectFolder, setUserName, useFilesMode } from './actions.js';
import { Button, Field, TextInput } from './widgets.js';
import { folderSupported } from '../store/folder.js';

const MSG_NAME_REQUIRED = '이름을 입력하세요.';
const NAME_HINT = '저장하는 견적에 작성자로 남습니다.';
const NO_FOLDER_ACCESS = '이 브라우저는 폴더에 직접 저장하지 못합니다. PC의 크롬·엣지를 쓰거나 "파일로 열기"를 이용하세요.';
const PC_ONLY = '견적 목록과 작업 폴더 연결은 PC 전용입니다.';

/**
 * The first screen: two lines about the program, the user's name (required) and the ways in: connect the work
 * folder, reconnect the remembered one, or open single files. On a narrow screen only files can be opened.
 * @returns {any}
 */
export function StartScreen() {
  const view = useStore((s) => ({ userName: s.userName, dir: s.dir, dirName: s.dirName, narrow: s.narrow }));
  const [name, setName] = useState(view.userName);
  const [nameError, setNameError] = useState('');
  const [busy, setBusy] = useState(false);
  const nameInput = useRef(null);
  const supported = folderSupported();
  const folderWork = supported && !view.narrow;
  const remembered = folderWork && view.dir !== null;

  /** Keeps the typed name; refuses to go on without one. */
  const nameReady = () => {
    const kept = setUserName(name);
    if (kept === '') {
      setNameError(MSG_NAME_REQUIRED);
      if (nameInput.current) nameInput.current.focus();
      return false;
    }
    setNameError('');
    return true;
  };

  // The folder actions must start inside the click (the browser shows its picker or permission prompt only then),
  // so nothing is awaited before them.
  const go = (action) => async () => {
    if (busy || !nameReady()) return;
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };
  const reconnect = go(allowFolder);
  const connect = go(connectFolder);
  const openFiles = go(async () => useFilesMode());
  let primary = openFiles;
  if (remembered) primary = reconnect;
  else if (folderWork) primary = connect;

  const commitName = (text) => {
    const kept = setUserName(text);
    if (kept !== '') setNameError('');
  };

  return html`
    <main class="app-start">
      <section class="app-start__card" aria-labelledby="app-start-title">
        <div class="app-start__head">
          <img class="app-start__logo" src="/favicon.svg" alt="" width="40" height="40" />
          <h1 class="ui-title" id="app-start-title">견적 작성</h1>
        </div>
        <div class="app-start__lead">
          <p>견적서를 만들고 고쳐서 엑셀·PDF로 내는 프로그램입니다.</p>
          <p class="ui-muted">견적과 품목단가표는 회사 공유폴더의 작업 폴더에 저장되어 함께 씁니다.</p>
        </div>
        <${Field} label="이름" required hint=${NAME_HINT} error=${nameError}>
          <${TextInput}
            value=${name}
            onInput=${(text) => setName(text)}
            onCommit=${commitName}
            onEnter=${() => primary()}
            inputRef=${nameInput}
            name="user-name"
            placeholder="예: 홍길동"
          />
        <//>
        <div class="app-start__actions">
          ${remembered && html`
            <${Button} kind="primary" disabled=${busy} onClick=${reconnect}>"${view.dirName}" 폴더 다시 연결<//>`}
          ${folderWork && html`
            <${Button} kind=${remembered ? 'default' : 'primary'} disabled=${busy} onClick=${connect}>작업 폴더 연결<//>`}
          <${Button} kind=${folderWork ? (remembered ? 'ghost' : 'default') : 'primary'} disabled=${busy} onClick=${openFiles}>
            파일로 열기
          <//>
        </div>
        ${view.narrow && html`<p class="app-start__note">${PC_ONLY}</p>`}
        ${!view.narrow && !supported && html`<p class="app-start__note" role="note">${NO_FOLDER_ACCESS}</p>`}
        ${folderWork && html`
          <p class="app-start__note ui-muted">
            파일로 열기는 작업 폴더 없이 견적 파일을 하나씩 열고 내려받아 저장합니다.
          </p>`}
      </section>
    </main>`;
}
