// The settings dialog (설정): the company settings of 설정.json in one scrolling form, and the things that belong
// to this computer only (the user's name and the seal). Only the approver (or anybody, while no approver is set)
// changes the company settings; saving reads 설정.json again first and refuses when somebody changed it since.
import { html, useEffect, useRef, useState } from '../vendor/ui.js';
import { registerDialog, useStore } from './state.js';
import { closeDialog, saveSettings, setUserName } from './actions.js';
import { Banner, Button, Dialog, Field, TextInput } from './widgets.js';
import {
  ApproverField, CompanyFields, ListFields, MdRateFields, RateFields, SealOrNote, TextFields, ThresholdFields, UnitFields,
  errorLabels, formErrors, formFromSettings, settingsFromForm,
} from './setup.js';
import { APP_VERSION } from '../config.js';

const MSG_NAME_REQUIRED = '이름을 입력하세요.';
const FILES_MODE_NOTE = '파일로 열기 모드에서는 회사 설정을 바꿀 수 없습니다. 작업 폴더를 연결하면 바꿀 수 있습니다.';
const UNSAVED_NOTE = '저장하지 않은 변경이 있습니다. 닫으면 고친 내용이 없어집니다.';

function Section({ id, title, note, children }) {
  return html`
    <section class="app-settings__section" aria-labelledby=${id}>
      <div class="ui-section-head">
        <h3 class="ui-section-head__title" id=${id}>${title}</h3>
        ${note && html`<p class="ui-section-head__note">${note}</p>`}
      </div>
      ${children}
    </section>`;
}

/** 이 PC: the name of the user of this computer and the seal kept in this browser (the approver's PC only). */
function ThisComputer() {
  const userName = useStore((s) => s.userName);
  const approver = useStore((s) => (typeof s.settings?.approver === 'string' ? s.settings.approver : ''));
  const [nameError, setNameError] = useState('');
  const commitName = (text) => {
    if (text.trim() === '') {
      setNameError(MSG_NAME_REQUIRED);
      return;
    }
    setUserName(text);
    setNameError('');
  };
  return html`
    <${Section} id="app-settings-pc" title="이 PC" note="이 컴퓨터의 브라우저에만 저장되고 작업 폴더에는 올라가지 않습니다.">
      <div class="app-form-grid">
        <${Field} label="내 이름" required error=${nameError} hint="저장하는 견적에 작성자로 남습니다.">
          <${TextInput} value=${userName} onCommit=${commitName} name="user-name" />
        <//>
      </div>
      <div class="ui-stack ui-stack--sm">
        <h4 class="ui-label">직인</h4>
        <${SealOrNote} approver=${approver} />
      </div>
    <//>`;
}

function Version() {
  return html`<p class="ui-small ui-muted app-settings__version">프로그램 버전 ${APP_VERSION}</p>`;
}

/** Files mode: there is no 설정.json to change, only this computer's things. */
function FilesModeSettings() {
  return html`
    <${Dialog} title="설정" onClose=${closeDialog} wide footer=${html`<${Button} onClick=${closeDialog}>닫기<//>`}>
      <div class="ui-stack ui-stack--lg">
        <${Banner}>${FILES_MODE_NOTE}<//>
        <${ThisComputer} />
        <${Version} />
      </div>
    <//>`;
}

function CompanySettings({ base, userName }) {
  const [form, setForm] = useState(() => formFromSettings(base, userName));
  const opened = useRef(null);
  if (opened.current === null) opened.current = JSON.stringify(form);
  const [tried, setTried] = useState(0);
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const body = useRef(null);
  const canEdit = base.approver === '' || base.approver === userName;
  const disabled = !canEdit || saving;
  const errors = formErrors(form, { full: true });
  const wrong = Object.keys(errors);
  const err = (key) => (tried > 0 ? errors[key] : undefined);
  const update = (patch) => setForm((f) => ({ ...f, ...(typeof patch === 'function' ? patch(f) : patch) }));
  const dirty = canEdit && JSON.stringify(form) !== opened.current;

  useEffect(() => {
    // After a refused save the first field with a problem gets the focus.
    if (tried === 0 || !body.current) return;
    const first = body.current.querySelector('[aria-invalid="true"]');
    if (first) first.focus();
  }, [tried]);

  const requestClose = () => {
    if (dirty && !saving) setLeaving(true);
    else closeDialog();
  };
  const save = async () => {
    if (wrong.length > 0) {
      setTried((n) => n + 1);
      return;
    }
    setSaving(true);
    const result = await saveSettings(settingsFromForm(form, base), { base });
    if (result === 'saved' || result === 'conflict') {
      closeDialog();
      return;
    }
    setSaving(false);
  };

  const parts = { form, update, err, disabled };
  const footer = html`
    ${tried > 0 && wrong.length > 0 && html`
      <p class="app-settings__missing" role="alert">채워야 할 항목: ${errorLabels(wrong)}</p>`}
    <${Button} onClick=${requestClose}>닫기<//>
    ${canEdit && html`<${Button} kind="primary" disabled=${saving} onClick=${save}>저장<//>`}`;

  return html`
    <${Dialog} title="설정" onClose=${requestClose} wide footer=${footer}>
      <div class="ui-stack ui-stack--lg" ref=${body}>
        ${leaving && html`
          <${Banner}
            kind="warn"
            action=${html`
              <${Button} size="sm" onClick=${() => setLeaving(false)}>계속 고치기<//>
              <${Button} size="sm" kind="danger" onClick=${closeDialog}>버리고 닫기<//>`}
          >${UNSAVED_NOTE}<//>`}
        ${!canEdit && html`<${Banner} kind="warn">설정은 확정자(${base.approver})만 바꿀 수 있습니다.<//>`}
        <${Section} id="app-settings-company" title="회사 정보" note="견적서 갑지에 들어가는 회사 정보입니다.">
          <${CompanyFields} ...${parts} />
        <//>
        <${Section} id="app-settings-rates" title="요율·조정" note="새 견적에 미리 들어가는 값입니다. 견적마다 바꿀 수 있습니다.">
          <${RateFields} ...${parts} full />
        <//>
        <${Section} id="app-settings-texts" title="기본 문구" note="새 견적에 미리 채워지는 문구입니다.">
          <${TextFields} ...${parts} />
        <//>
        <${Section} id="app-settings-md" title="M/D 단가" note="인건비 품목(투입 인원 × 일수)에 쓰는 하루 단가입니다.">
          <${MdRateFields} ...${parts} />
        <//>
        <${Section} id="app-settings-units" title="단위 목록">
          <${UnitFields} ...${parts} />
        <//>
        <${Section} id="app-settings-thresholds" title="점검 기준" note="원가율(원가 ÷ 합계 금액)로 견적의 여유를 판정합니다.">
          <${ThresholdFields} ...${parts} />
        <//>
        <${Section}
          id="app-settings-lists"
          title="내부 용어·협력사명"
          note="고객에게 나가는 문서에 들어가면 안 되는 말입니다. 내보내기 전 점검에서 찾아 알려 줍니다."
        >
          <${ListFields} ...${parts} />
        <//>
        <${Section} id="app-settings-approver" title="확정자">
          <${ApproverField} ...${parts} />
        <//>
        <${ThisComputer} />
        <${Version} />
      </div>
    <//>`;
}

/**
 * The 설정 dialog (registered as 'settings'). Takes no props: the settings in the state when it opens are the
 * form's starting point and the base of the conflict check on saving.
 * @returns {any}
 */
export function SettingsDialog() {
  const view = useStore((s) => ({ mode: s.mode, settings: s.settings, userName: s.userName }));
  const [base] = useState(() => view.settings);
  if (view.mode === 'files' || !base) return html`<${FilesModeSettings} />`;
  return html`<${CompanySettings} base=${base} userName=${view.userName} />`;
}

registerDialog('settings', SettingsDialog);
