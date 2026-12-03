// Harness module of tools/quote/e2e/kit.cjs (loaded by kit.html): every widget of the UI kit in every kind and
// state, on one page. Each callback is recorded in window.__kit.events so that the Playwright script can read
// what happened; window.__kit also carries a few functions that change the page from the outside.
// Layout of this page itself is set through the CSSOM (style objects), which the security policy allows; the
// widgets under test never do that. All names and amounts here are invented.
import { html, render, useReducer, useState } from '../../../quote/js/vendor/ui.js';
import { formatInt, parseMoney } from '../../../quote/js/core/num.js';
import {
  Banner, Button, Checkbox, Count, Dialog, Empty, Field, Mark, Money, NumberInput, Select, Tabs, Tag, TextArea,
  TextInput, Toasts, commitPendingInput, hasPendingInput, isComposing,
} from '../../../quote/js/ui/widgets.js';

const kit = { events: [], commitPendingInput, hasPendingInput, isComposing };
window.__kit = kit;

/** Records one callback: ['name.commit', '샘플모터스(주)']. */
function log(name, detail) {
  kit.events.push(detail === undefined ? [name] : [name, detail]);
}

const PAGE = { maxWidth: '1080px', margin: '0 auto', padding: '24px 16px 200px' };
const COLUMNS = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '16px 24px' };
const NARROW = { maxWidth: '320px' };
const AMOUNTS = { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: '8px 32px' };

const UNITS = ['식', 'SET', 'EA', 'M/D', '대', '개'].map((u) => ({ value: u, label: u }));
const ADJUST_UNITS = [
  { value: 1000, label: '천원' },
  { value: 10000, label: '만원' },
  { value: 100000, label: '십만원' },
  { value: 1000000, label: '백만원' },
];
const PAYMENTS = [
  { value: '', label: '고르세요' },
  { value: 'cash', label: '현금' },
  { value: 'note', label: '어음' },
];
const BASIS = [
  { value: 'confirmed', label: '확인' },
  { value: 'estimated', label: '추정' },
  { value: 'assumed', label: '가정', disabled: true },
];

function Section({ title, note, children }) {
  return html`
    <section class="ui-stack">
      <div class="ui-section-head">
        <h2 class="ui-section-head__title">${title}</h2>
        ${note && html`<p class="ui-section-head__note">${note}</p>`}
      </div>
      ${children}
    </section>`;
}

function Buttons() {
  const kinds = [['default', '검토 요청'], ['primary', '저장'], ['ghost', '엑셀 가져오기'], ['danger', '삭제']];
  return html`
    <${Section} title="버튼" note="종류 네 가지 · 크기 두 가지 · 쓸 수 없는 상태">
      <div class="ui-row">
        ${kinds.map(([kind, text]) => html`
          <${Button} kind=${kind} data-kit=${`btn-${kind}`} onClick=${() => log('btn.click', kind)}>${text}<//>`)}
        <${Button} kind="primary" title="저장 (Ctrl+S)" data-kit="btn-kbd" onClick=${() => log('btn.click', 'kbd')}>
          저장 <kbd>Ctrl+S</kbd>
        <//>
        <${Button} aria-pressed="true" data-kit="btn-pressed">일식<//>
      </div>
      <div class="ui-row">
        ${kinds.map(([kind, text]) => html`
          <${Button} kind=${kind} size="sm" data-kit=${`btn-sm-${kind}`}>${text}<//>`)}
      </div>
      <div class="ui-row">
        ${kinds.map(([kind, text]) => html`
          <${Button} kind=${kind} disabled data-kit=${`btn-off-${kind}`} onClick=${() => log('btn.click', `off-${kind}`)}>
            ${text}
          <//>`)}
      </div>
    <//>`;
}

function Inputs() {
  const [name, setName] = useState('테스트산업(주)');
  const [query, setQuery] = useState('');
  const [date, setDate] = useState('2026-12-03');
  const [notes, setNotes] = useState('상기 금액은 부가가치세 별도입니다.');
  const [price, setPrice] = useState('300');
  const [priceError, setPriceError] = useState('');
  const [rate, setRate] = useState('3');
  const [unit, setUnit] = useState('식');
  const [adjustUnit, setAdjustUnit] = useState(1000000);
  const [seal, setSeal] = useState(true);
  const [tail, setTail] = useState(false);
  kit.setName = setName;

  const commitPrice = (text) => {
    log('price.commit', text);
    const parsed = parseMoney(text);
    if (!parsed.ok) {
      setPriceError('숫자만 넣을 수 있습니다');
      return;
    }
    setPriceError('');
    setPrice(formatInt(parsed.value));
  };

  return html`
    <${Section} title="입력" note="글자 · 숫자 · 고르기 · 표시">
      <div style=${COLUMNS}>
        <div class="ui-stack">
          <${Field} label="수신" required hint="견적서에 그대로 인쇄됩니다">
            <${TextInput}
              value=${name}
              name="customer"
              data-kit="name"
              onInput=${(v) => log('name.input', v)}
              onCommit=${(v) => { log('name.commit', v); setName(v.trim()); }}
            />
          <//>
          <${Field} label="검색">
            <${TextInput}
              type="search"
              value=${query}
              placeholder="거래처 · 공사명 검색"
              data-kit="query"
              onInput=${setQuery}
              onCommit=${(v) => log('query.commit', v)}
              onEnter=${(v) => log('query.enter', v)}
            />
          <//>
          <p class="ui-small ui-muted">검색어: <span data-kit="query-echo">${query}</span></p>
          <${Field} label="공사명" required error="공사명을 적어 주세요">
            <${TextInput} value="" placeholder="예: 조립라인 컨베이어 이설 공사" data-kit="project" />
          <//>
          <${Field} label="개정" hint="확정한 견적은 고칠 수 없습니다">
            <${TextInput} value="R0" disabled data-kit="rev" />
          <//>
          <${Field} label="견적일">
            <${TextInput} type="date" value=${date} data-kit="date" onCommit=${(v) => { log('date.commit', v); setDate(v); }} />
          <//>
        </div>
        <div class="ui-stack">
          <${Field} label="특기사항" hint="Ctrl+Enter로 바로 반영합니다">
            <${TextArea} value=${notes} rows=${3} data-kit="notes" onCommit=${(v) => { log('notes.commit', v); setNotes(v); }} />
          <//>
          <${Field} label="M/D 단가 (천원)" error=${priceError}>
            <${NumberInput} value=${price} data-kit="price" onCommit=${commitPrice} />
          <//>
          <${Field} label="관리비 (%)">
            <${NumberInput} value=${rate} align="left" data-kit="rate" onCommit=${(v) => { log('rate.commit', v); setRate(v); }} />
          <//>
          <${Field} label="수량" hint="쓸 수 없는 숫자 칸">
            <${NumberInput} value="10" disabled data-kit="qty-off" />
          <//>
          <div style=${NARROW}>
            <div class="ui-row">
              <${NumberInput} value="3" size="sm" ariaLabel="관리비 요율" data-kit="rate-sm" />
              <${NumberInput} value="7" size="sm" align="center" ariaLabel="기업이윤 요율" data-kit="profit-sm" />
              <${TextInput} value="2인 5일" size="sm" ariaLabel="사양" data-kit="spec-sm" />
            </div>
          </div>
        </div>
        <div class="ui-stack">
          <${Field} label="단위">
            <${Select} value=${unit} options=${UNITS} data-kit="unit" onChange=${(v) => { log('unit.change', v); setUnit(v); }} />
          <//>
          <${Field} label="조정 단위" hint="값이 숫자인 목록">
            <${Select}
              value=${adjustUnit}
              options=${ADJUST_UNITS}
              data-kit="adjust-unit"
              onChange=${(v) => { log('adjust.change', [typeof v, v]); setAdjustUnit(v); }}
            />
          <//>
          <${Field} label="근거" hint="고쳐도 받아들이지 않는 목록">
            <${Select} value="confirmed" options=${BASIS} data-kit="basis" onChange=${(v) => log('basis.change', v)} />
          <//>
          <${Field} label="납기" hint="쓸 수 없는 목록">
            <${Select} value="식" options=${UNITS} disabled data-kit="unit-off" />
          <//>
          <${Field} label="결제 조건" required error="하나를 골라 주세요">
            <${Select} value="" options=${PAYMENTS} data-kit="payment" />
          <//>
          <div class="ui-row">
            <${Select} value="EA" options=${UNITS} size="sm" ariaLabel="단위" data-kit="unit-sm" />
          </div>
          <div class="ui-stack ui-stack--sm">
            <${Checkbox} checked=${seal} label="직인 넣기" data-kit="seal" onChange=${(v) => { log('seal.change', v); setSeal(v); }} />
            <${Checkbox}
              checked=${tail}
              label="내역서 끝에 관리비·기업이윤 줄 표시"
              data-kit="tail"
              onChange=${(v) => { log('tail.change', v); setTail(v); }}
            />
            <${Checkbox} checked=${false} label="받아들이지 않는 표시" data-kit="stuck" onChange=${(v) => log('stuck.change', v)} />
            <${Checkbox} checked disabled label="확정본 (바꿀 수 없음)" data-kit="check-off" />
            <${Checkbox} checked=${false} ariaLabel="1번 줄 선택" data-kit="check-bare" />
          </div>
        </div>
      </div>
    <//>`;
}

function TabsDemo() {
  const [tab, setTab] = useState('items');
  const items = [
    { id: 'header', label: '기본정보' },
    { id: 'items', label: '내역' },
    { id: 'cost', label: '원가·마진' },
    {
      id: 'checks',
      label: '점검',
      badge: html`<${Count} kind="danger" label="오류 1건">1<//><${Count} kind="warn" label="경고 4건">4<//>`,
    },
    { id: 'output', label: '미리보기·출력', badge: 2 },
    { id: 'later', label: '준비 중', disabled: true },
  ];
  return html`
    <${Section} title="탭" note="화살표 키로 옮겨 다닙니다">
      <${Tabs}
        items=${items}
        value=${tab}
        ariaLabel="견적 편집"
        idBase="kit-tab"
        onChange=${(id) => { log('tab.change', id); setTab(id); }}
      />
      <div role="tabpanel" id=${`kit-tab-${tab}-panel`} aria-labelledby=${`kit-tab-${tab}`} data-kit="tab-panel">
        <p class="ui-small ui-muted">고른 탭: ${items.find((it) => it.id === tab).label}</p>
      </div>
    <//>`;
}

function Marks() {
  return html`
    <${Section} title="태그 · 개수 · 표시 · 금액">
      <div class="ui-row" data-kit="tags">
        <${Tag}>작성중<//>
        <${Tag} kind="warn">검토요청<//>
        <${Tag} kind="ok">확정<//>
        <${Tag} kind="brand">가져옴<//>
        <${Tag} kind="danger">원가 이하<//>
        <${Tag} dashed>가정<//>
        <${Count}>12<//>
        <${Count} kind="brand">3<//>
        <${Count} kind="ok">8<//>
        <${Count} kind="warn">4<//>
        <${Count} kind="danger">1<//>
        <${Mark} kind="error" />
        <${Mark} kind="warn" />
        <${Mark} kind="ok" />
        <${Mark} kind="info" />
      </div>
      <dl style=${AMOUNTS} data-kit="money">
        <div><dt class="ui-label">직접비 합계</dt><dd><${Money} won=${17770000} /></dd></div>
        <div><dt class="ui-label">천원 단위</dt><dd><${Money} won=${1234500} unit=${1000} /></dd></div>
        <div><dt class="ui-label">조정</dt><dd><${Money} won=${-547000} /></dd></div>
        <div><dt class="ui-label">증감</dt><dd><${Money} won=${453000} signed /></dd></div>
        <div><dt class="ui-label">원가 미입력</dt><dd><${Money} won=${null} /></dd></div>
        <div><dt class="ui-label">합계</dt><dd class="ui-title"><${Money} won=${20000000} /></dd></div>
      </dl>
    <//>`;
}

function Notices() {
  return html`
    <${Section} title="안내 줄 · 빈 화면">
      <${Banner} data-kit="banner-info">작업 폴더 없이 열어 원가율 기준·내부 용어 점검은 빠졌습니다.<//>
      <${Banner}
        kind="warn"
        data-kit="banner-warn"
        action=${html`<${Button} size="sm" onClick=${() => log('banner.action')}>개정 시작<//>`}
      >
        확정된 견적입니다. 고치려면 개정을 시작하세요.
      <//>
      <${Banner} kind="danger" data-kit="banner-danger">엑셀 수식과 화면 금액이 달라 만들지 않았습니다.<//>
      <div class="ui-panel">
        <${Empty} title="견적이 없습니다">
          <p>새 견적을 만들거나 엑셀 견적서를 가져오세요.</p>
          <div class="ui-row"><${Button} kind="primary">+ 새 견적<//><${Button} kind="ghost">엑셀 가져오기<//></div>
        <//>
      </div>
    <//>`;
}

function Surfaces() {
  const quotes = [
    ['조립라인 컨베이어 이설 공사', '테스트산업(주)', 20000000, 'neutral', '작성중', 'R0', '12.03 김대리'],
    ['팔레트 리프터 개조', '샘플모터스(주)', 64000000, 'warn', '검토요청', 'R0', '11.21 박주임'],
    ['검사 지그 3종 제작', '가상전자(주)', 21000000, 'ok', '확정', 'R1', '11.27 박주임'],
  ];
  return html`
    <${Section} title="목록 줄 · 패널 · 표">
      <div style=${COLUMNS}>
        <div class="ui-panel">
          <ul class="ui-list" data-kit="list">
            ${quotes.map(([project, customer, total, kind, status, rev, saved], i) => html`
              <li>
                <button type="button" class="ui-list__item" aria-current=${i === 0 ? 'true' : undefined}>
                  <span class="ui-list__title">${project}</span>
                  <span class="ui-list__meta"><span>${customer}</span><${Money} won=${total} /></span>
                  <span class="ui-list__meta"><span><${Tag} kind=${kind}>${status}<//> ${rev}</span><span>${saved}</span></span>
                </button>
              </li>`)}
          </ul>
        </div>
        <div class="ui-panel">
          <div class="ui-panel__head">
            <span>품목 불러오기</span><span class="ui-spacer"></span><${Count} kind="brand">2<//>
          </div>
          <div class="ui-panel__body">
            <p class="ui-label">품목단가표 · 2건</p>
            <p class="ui-small ui-muted">넣은 품목은 근거 "추정"으로 들어가고 출처가 붙습니다.</p>
          </div>
        </div>
      </div>
      <div class="ui-table-wrap">
        <table class="ui-table" data-kit="table">
          <thead>
            <tr><th>품명</th><th>사양</th><th class="is-num">수량</th><th>단위</th><th class="is-num">단가</th><th class="is-num">금액</th><th>근거</th></tr>
          </thead>
          <tbody>
            <tr class="is-group"><td>1 설계</td><td>M/D 기준</td><td></td><td></td><td></td><td class="is-num">3,000</td><td></td></tr>
            <tr>
              <td><${Mark} kind="warn" /> 기구 설계</td><td>2인 5일</td><td class="is-num">10</td><td>M/D</td>
              <td class="is-num">300</td><td class="is-num">3,000</td><td><${Tag} kind="ok">확인<//></td>
            </tr>
            <tr class="is-group"><td>2 컨베이어 이설</td><td>L=18m</td><td></td><td></td><td></td><td class="is-num">14,770</td><td></td></tr>
            <tr>
              <td><${Mark} kind="error" /> 구동부 재조립</td><td>3.7kW 모터</td><td class="is-num">3</td><td>SET</td>
              <td class="is-num">1,150</td><td class="is-num">3,450</td><td><${Tag} kind="warn">추정<//></td>
            </tr>
          </tbody>
        </table>
      </div>
    <//>`;
}

let toastSeq = 0;

function Overlays() {
  const [open, setOpen] = useState(null);
  const [asking, setAsking] = useState(false);
  const [toasts, setToasts] = useState([]);
  const [target, setTarget] = useState('19,000,000');
  const [project, setProject] = useState('조립라인 컨베이어 이설 공사');

  const addToast = (kind, text, extra = {}) => {
    toastSeq += 1;
    const id = `t${toastSeq}`;
    setToasts((list) => [...list, { id, kind, text, ...extra }]);
  };
  const dismiss = (id) => {
    log('toast.dismiss', id);
    setToasts((list) => list.filter((item) => item.id !== id));
  };
  const close = (how) => {
    log('dialog.close', how);
    setOpen(null);
  };
  const answer = (how) => {
    log('ask.close', how);
    setAsking(false);
  };
  kit.addToast = addToast;
  kit.clearToasts = () => setToasts([]);

  const copyFooter = html`
    <${Button} data-kit="dialog-cancel" onClick=${() => close('cancel')}>취소<//>
    <${Button} kind="primary" data-kit="dialog-ok" onClick=${() => close('ok')}>복사<//>`;
  const stickyFooter = html`
    <${Button} data-kit="sticky-reload" onClick=${() => close('reload')}>다시 불러오기<//>
    <${Button} kind="danger" data-kit="sticky-overwrite" onClick=${() => close('overwrite')}>덮어쓰기<//>`;

  return html`
    <${Section} title="대화상자 · 알림" note="대화상자가 떠 있어도 알림은 그 위에 보입니다">
      <div class="ui-row">
        <${Button} data-kit="open-dialog" onClick=${() => setOpen('copy')}>견적 복사<//>
        <${Button} data-kit="open-wide" onClick=${() => setOpen('wide')}>넓은 대화상자<//>
        <${Button} data-kit="open-sticky" onClick=${() => setOpen('sticky')}>꼭 답해야 하는 대화상자<//>
        <${Button} data-kit="open-text" onClick=${() => setOpen('text')}>글만 있는 대화상자<//>
      </div>
      <div class="ui-row">
        <${Button} data-kit="toast-ok" onClick=${() => addToast('ok', '저장했습니다')}>알림: 완료<//>
        <${Button} data-kit="toast-warn" onClick=${() => addToast('warn', '옮겨 온 단가 1건을 다시 확인하세요')}>알림: 주의<//>
        <${Button} data-kit="toast-error" onClick=${() => addToast('error', '엑셀에서 닫고 다시 시도하세요')}>알림: 오류<//>
        <${Button}
          data-kit="toast-action"
          onClick=${() => addToast('ok', '줄을 지웠습니다', { action: { label: '되돌리기', onClick: () => log('toast.action') } })}
        >
          알림: 되돌리기
        <//>
        <${Button} data-kit="toast-brief" onClick=${() => addToast('ok', '곧 사라지는 알림', { duration: 300 })}>알림: 짧게<//>
        <${Button} data-kit="toast-held" onClick=${() => addToast('ok', '마우스를 올리면 머무는 알림', { duration: 1200 })}>
          알림: 머물기
        <//>
      </div>

      ${open === 'copy' && html`
        <${Dialog} title="복사해서 새 견적" onClose=${() => close('dismiss')} footer=${copyFooter}>
          <div class="ui-stack">
            <${Field} label="새 공사명" required>
              <${TextInput} value=${project} data-kit="dialog-name" onCommit=${(v) => { log('project.commit', v); setProject(v); }} />
            <//>
            <${Field} label="목표 합계 (원)">
              <${NumberInput} value=${target} data-kit="dialog-number" onCommit=${(v) => { log('target.commit', v); setTarget(v); }} />
            <//>
            <div class="ui-row">
              <${Button} size="sm" data-kit="dialog-toast" onClick=${() => addToast('error', '같은 이름의 견적이 있습니다')}>
                알림 띄우기
              <//>
              <${Button} size="sm" data-kit="dialog-ask" onClick=${() => setAsking(true)}>한 번 더 묻기<//>
            </div>
          </div>
        <//>`}

      ${open === 'wide' && html`
        <${Dialog} title="품목 불러오기" wide onClose=${() => close('dismiss')}>
          <${Empty} title="찾은 품목이 없습니다"><p>검색어를 바꿔 보세요.</p><//>
        <//>`}

      ${open === 'sticky' && html`
        <${Dialog} title="다른 사람이 저장했습니다" footer=${stickyFooter}>
          <p>박주임 · 2026-12-03 14:20</p>
        <//>`}

      ${open === 'text' && html`
        <${Dialog} title="확정했습니다" onClose=${() => close('dismiss')} footer=${html`
          <${Button} kind="primary" data-kit="text-ok" onClick=${() => close('ok')}>확인<//>`}>
          <p>R0으로 확정했습니다.</p>
        <//>`}

      ${asking && html`
        <${Dialog} title="같은 이름으로 만들까요?" onClose=${() => answer('dismiss')} footer=${html`
          <${Button} data-kit="ask-no" onClick=${() => answer('no')}>아니요<//>
          <${Button} kind="primary" data-kit="ask-yes" onClick=${() => answer('yes')}>만들기<//>`}>
          <p>목록에 같은 공사명이 두 번 보이게 됩니다.</p>
        <//>`}

      <${Toasts} items=${toasts} onDismiss=${dismiss} />
    <//>`;
}

function App() {
  const [, rerender] = useReducer((n) => n + 1, 0);
  kit.rerender = rerender;
  return html`
    <main style=${PAGE} data-kit="ready">
      <div class="ui-stack ui-stack--lg">
        <header class="ui-stack ui-stack--sm">
          <h1 class="ui-title">공통 컨트롤</h1>
          <p class="ui-muted">견적 작성 프로그램의 모든 화면이 쓰는 컨트롤입니다. 여기 보이는 거래처·금액은 가상의 예시입니다.</p>
        </header>
        <${Buttons} />
        <${Inputs} />
        <${TabsDemo} />
        <${Marks} />
        <${Notices} />
        <${Surfaces} />
        <${Overlays} />
      </div>
    </main>`;
}

render(html`<${App} />`, document.getElementById('kit'));
