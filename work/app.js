// 수성시스템스 직원 업무 일보 — 설치형 웹앱(PWA). 라이브러리 없이 Supabase Auth·REST를 직접 부른다.
// 데이터: public.work_projects(프로젝트 목록), public.work_reports(일보), public.profiles(이름·역할)
// 업무 메뉴(긴급 현황·ERP)는 erp.js. 주소 #e/… 로 연다. ERP 역할이 없는 직원에게는 일보만 보인다.
import { api, auth, session } from './sb.js';
import { applyMode, erpHash, initErp, isErp, nav, resetErp, viewErp } from './erp.js';

const KINDS = ['설계', '견적', '제작', '조립', '배선', '시운전', '설치', '출장', '구매', '관리', '기타'];
const STAGE = { design: '설계', build: '제작', install: '설치', accept: '검수', won: '수주', nego: '협상', submitted: '견적 제출', quote: '견적', internal: '사내', as: 'A/S' };
const ACTIVE = ['won', 'design', 'build', 'install', 'accept'];

const $ = (s, r = document) => r.querySelector(s);
// null을 빼고 자식을 바꿔 끼운다(replaceChildren은 null을 "null" 글자로 넣음)
const put = (el, ...kids) => el.replaceChildren(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
const app = $('#app');
let me = null;          // profiles 행
let projects = [];      // work_projects
let tab = 'today';

// ---------- 작은 도우미 ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
function toast(msg, undo) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  if (undo) t.append(h('button', { text: '되돌리기', onclick: () => { t.hidden = true; undo(); } }));
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, undo ? 8000 : 2600);
}
// 한국 시간 기준 날짜(YYYY-MM-DD)
function kstDate(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 864e5);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
function fmtDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  const w = '일월화수목금토'[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${m}/${d}(${w})`;
}
const fmtH = (n) => (Math.round(Number(n) * 10) / 10).toString();
const projName = (code) => (projects.find((p) => p.code === code) || {}).name || code;
function errText(e) {
  const m = String(e && e.message || e);
  if (/Invalid login/i.test(m)) return '이메일 또는 비밀번호가 맞지 않습니다.';
  if (/Email not confirmed/i.test(m)) return '메일함의 확인 링크를 먼저 눌러 주세요.';
  if (/already registered/i.test(m)) return '이미 가입된 이메일입니다. 로그인해 주세요.';
  if (/Password should be/i.test(m)) return '비밀번호는 6자 이상이어야 합니다.';
  if (/row-level security|42501/i.test(m)) return '권한이 없습니다(당일·전날 기록만 고칠 수 있습니다).';
  if (/Failed to fetch|NetworkError/i.test(m)) return '인터넷 연결을 확인해 주세요.';
  return m;
}

// ---------- 설치 버튼 ----------
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; $('#btn-install').hidden = false; });
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
$('#btn-install').addEventListener('click', async () => {
  if (deferredInstall) { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; $('#btn-install').hidden = true; }
  else showInstallHelp();
});
function showInstallHelp() {
  tab = 'help'; setTabs(); put(app, installHelp(true));
}
function installHelp(withBack) {
  return h('section', { class: 'card' },
    h('h2', { text: '앱 설치 방법' }),
    h('h3', { text: 'PC (크롬·엣지)' }),
    h('ol', { class: 'howto' }, h('li', { text: '이 주소를 크롬이나 엣지로 엽니다: suseongsystems.com/work' }), h('li', { text: '주소창 오른쪽의 설치 아이콘(모니터+화살표)을 누르거나, 위의 [앱 설치] 버튼을 누릅니다.' }), h('li', { text: '바탕화면·시작 메뉴에 「수성 일보」가 생깁니다.' })),
    h('h3', { text: '안드로이드 폰 (크롬·삼성 인터넷)' }),
    h('ol', { class: 'howto' }, h('li', { text: '주소를 열고 [앱 설치] 버튼, 또는 메뉴(⋮) → 「앱 설치」/「홈 화면에 추가」를 누릅니다.' })),
    h('h3', { text: '아이폰 (사파리)' }),
    h('ol', { class: 'howto' }, h('li', { text: '사파리로 주소를 엽니다(카카오톡 안 브라우저 말고).' }), h('li', { text: '아래 공유 버튼(네모+화살표) → 「홈 화면에 추가」 → 추가.' })),
    h('p', { class: 'muted small', text: '설치 후에도 인터넷이 연결돼 있어야 저장됩니다. 로그인은 한 번 하면 유지됩니다.' }),
    withBack ? h('button', { class: 'btn ghost wide', onclick: () => { tab = 'today'; route(); }, text: '돌아가기' }) : null);
}

// ---------- 화면 전환 ----------
// 새 가입자의 profiles.role은 'pending'이다. staff·admin만 승인된 사람으로 본다
const ok = (p) => p.role === 'staff' || p.role === 'admin';
const approved = () => !!me && ok(me);
function setTabs() {
  const on = approved();
  // 직원은 일보가 주 화면이라 위쪽 탭으로 늘 보인다. 관리자는 메뉴 안의 '업무 일보'로 옮기고,
  // 폰에서 일보 화면을 볼 때만 화면끼리 오가는 탭으로 쓴다(넓은 화면은 erp.css가 숨김)
  const inMenu = on && isErp() && me.role === 'admin';
  $('#tabs').hidden = !on || (inMenu && !!erpHash());
  document.body.classList.toggle('daily-in-menu', inMenu);
  $('#tab-admin').hidden = !(me && me.role === 'admin');
  for (const b of document.querySelectorAll('#tabs button')) b.classList.toggle('on', !erpHash() && b.dataset.tab === tab);
  nav(); app.classList.toggle('wide', isErp() && !!erpHash());
  $('#btn-logout').hidden = !session();
  $('#who').textContent = me ? (me.name || me.email) + (me.role === 'admin' ? ' · 관리자' : '') : '';
}
for (const b of document.querySelectorAll('#tabs button')) b.addEventListener('click', () => { tab = b.dataset.tab; if (location.hash) history.replaceState(null, '', location.pathname); route(); });
window.addEventListener('hashchange', () => { route(); scrollTo(0, 0); });
$('#btn-logout').addEventListener('click', async () => { await auth.signOut(); forget(); route(); });
// 같은 PC에서 다른 사람이 로그인해도 앞사람 자료가 남지 않게 비운다
function forget() { me = null; projects = []; tab = 'today'; if (location.hash) history.replaceState(null, '', location.pathname); resetErp(); }

// 화면을 바꾼 뒤 늦게 도착한 앞 화면의 자료가 덮어쓰지 않게 차례를 센다
let turn = 0;
async function route() {
  turn += 1;
  setTabs();
  if (!session()) return viewLogin();
  try {
    if (!me) {
      const rows = await api.get('profiles', { select: 'id,email,name,role', id: 'eq.' + session().user.id });
      me = rows[0] || null;
      // 관리자는 긴급 현황부터 연다. 직원은 지금처럼 오늘 일보부터
      if (approved() && await initErp(me, toast) && me.role === 'admin' && !location.hash && tab === 'today') history.replaceState(null, '', '#e/home');
    }
    if (!me) return viewMsg('계정 정보를 찾지 못했습니다. 관리자에게 알려 주세요.');
    setTabs();
    if (!approved()) return viewPending();
    if (erpHash() && isErp()) return await viewErp(app);
    if (erpHash()) history.replaceState(null, '', location.pathname);
    if (!projects.length) projects = await api.get('work_projects', { select: 'code,name,client,stage,sort', active: 'eq.true', order: 'sort.asc' });
    if (tab === 'mine') return viewMine();
    if (tab === 'admin' && me.role === 'admin') return viewAdmin();
    tab = 'today'; setTabs();
    return viewToday();
  } catch (e) {
    if (e.status === 401) { await auth.signOut(); forget(); return viewLogin('다시 로그인해 주세요.'); }
    viewMsg(errText(e));
  }
}
function viewMsg(msg) { put(app, h('div', { class: 'card' }, h('p', { text: msg }), h('button', { class: 'btn ghost', onclick: () => location.reload(), text: '다시 시도' }))); }

// ---------- 로그인·가입 ----------
function viewLogin(notice) {
  let mode = 'in';
  const box = h('section', { class: 'card' });
  const draw = () => {
    const email = h('input', { type: 'email', id: 'em', autocomplete: 'email', required: true, inputmode: 'email' });
    const pw = h('input', { type: 'password', id: 'pw', autocomplete: mode === 'in' ? 'current-password' : 'new-password', required: true, minlength: '6' });
    const name = h('input', { type: 'text', id: 'nm', autocomplete: 'name', required: true, placeholder: '예: 홍길동' });
    const msg = h('p', { class: 'note warn', hidden: !notice, text: notice || '' });
    const go = h('button', { class: 'btn wide', type: 'submit', text: mode === 'in' ? '로그인' : '가입 신청' });
    const form = h('form', {
      onsubmit: async (e) => {
        e.preventDefault(); go.disabled = true; msg.hidden = true;
        try {
          if (mode === 'in') await auth.signIn(email.value.trim(), pw.value);
          else {
            const r = await auth.signUp(email.value.trim(), pw.value, name.value.trim());
            if (!r.session) { msg.className = 'note'; msg.textContent = '가입 신청됨. 메일함에서 확인 링크를 누른 뒤 로그인해 주세요.'; msg.hidden = false; go.disabled = false; return; }
          }
          me = null; route();
        } catch (err) { msg.className = 'note warn'; msg.textContent = errText(err); msg.hidden = false; go.disabled = false; }
      },
    },
      h('h2', { text: mode === 'in' ? '로그인' : '처음 가입' }),
      mode === 'up' ? [h('label', { class: 'f', for: 'nm', text: '이름' }), name] : null,
      h('label', { class: 'f', for: 'em', text: '이메일' }), email,
      h('label', { class: 'f', for: 'pw', text: '비밀번호 (6자 이상)' }), pw,
      msg, go);
    put(box, form,
      h('p', { class: 'small' }, mode === 'in' ? '처음이면 ' : '이미 가입했으면 ',
        h('button', { class: 'linkbtn', type: 'button', onclick: () => { mode = mode === 'in' ? 'up' : 'in'; notice = ''; draw(); }, text: mode === 'in' ? '가입 신청' : '로그인' })),
      mode === 'in' ? h('p', { class: 'small' }, h('button', {
        class: 'linkbtn', type: 'button', text: '비밀번호를 잊었어요',
        onclick: async () => {
          const em = email.value.trim(); if (!em) { msg.textContent = '이메일을 먼저 적어 주세요.'; msg.hidden = false; return; }
          try { await auth.recover(em); msg.className = 'note'; msg.textContent = '비밀번호 재설정 메일을 보냈습니다.'; msg.hidden = false; } catch (err) { msg.className = 'note warn'; msg.textContent = errText(err); msg.hidden = false; }
        },
      })) : null);
  };
  draw();
  put(app, box, standalone() ? null : installHelp(false));
}
function viewPending() {
  put(app, h('section', { class: 'card' },
    h('h2', { text: '승인 대기 중' }),
    h('p', { text: '가입이 접수됐습니다. 관리자(전무님)가 승인하면 일보를 쓸 수 있습니다.' }),
    h('button', { class: 'btn ghost', onclick: () => { me = null; route(); }, text: '승인됐는지 다시 확인' })));
}
function viewSetPassword() {
  const pw = h('input', { type: 'password', id: 'npw', autocomplete: 'new-password', minlength: '6', required: true });
  const msg = h('p', { class: 'note warn', hidden: true });
  put(app, h('section', { class: 'card' }, h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      try { await auth.updatePassword(pw.value); toast('비밀번호를 바꿨습니다'); route(); } catch (err) { msg.textContent = errText(err); msg.hidden = false; }
    },
  }, h('h2', { text: '새 비밀번호' }), h('label', { class: 'f', for: 'npw', text: '새 비밀번호 (6자 이상)' }), pw, msg, h('button', { class: 'btn wide', type: 'submit', text: '저장' }))));
}

// ---------- 오늘 일보 ----------
async function viewToday(editRow) {
  const my = turn;
  const today = kstDate(0), yday = kstDate(-1);
  let date = editRow ? editRow.work_date : today;
  const rows = await api.get('work_reports', { select: '*', user_id: 'eq.' + me.id, work_date: 'gte.' + yday, order: 'created_at.asc' });
  if (my !== turn) return;

  // 입력 칸
  const sel = h('select', { id: 'pj' },
    h('option', { value: '', text: '— 프로젝트 고르기 —' }),
    group('진행 중 (수주)', projects.filter((p) => ACTIVE.includes(p.stage))),
    group('견적·협상', projects.filter((p) => ['nego', 'submitted', 'quote'].includes(p.stage) && !p.code.startsWith('_'))),
    group('기타', projects.filter((p) => p.code.startsWith('_'))));
  function group(label, list) {
    return list.length ? h('optgroup', { label }, list.map((p) => h('option', { value: p.code, text: (p.client ? p.client + ' · ' : '') + p.name + (STAGE[p.stage] ? ` [${STAGE[p.stage]}]` : '') }))) : null;
  }
  let kind = editRow ? editRow.kind : '';
  const kinds = h('div', { class: 'chips', role: 'group', 'aria-label': '작업 구분' }, KINDS.map((k) => h('button', {
    type: 'button', 'aria-pressed': String(k === kind), class: k === kind ? 'on' : '', text: k,
    onclick: (e) => { kind = k; for (const b of kinds.children) { b.classList.toggle('on', b === e.currentTarget); b.setAttribute('aria-pressed', String(b === e.currentTarget)); } },
  })));
  let hours = editRow ? Number(editRow.hours) : 8;
  const hOut = h('output', { text: fmtH(hours) + 'h' });
  const setH = (v) => { hours = Math.min(24, Math.max(0.5, Math.round(v * 2) / 2)); hOut.textContent = fmtH(hours) + 'h'; };
  const hoursBox = h('div', { class: 'hours' },
    h('button', { type: 'button', class: 'step', 'aria-label': '30분 줄이기', onclick: () => setH(hours - 0.5), text: '−' }), hOut,
    h('button', { type: 'button', class: 'step', 'aria-label': '30분 늘리기', onclick: () => setH(hours + 0.5), text: '+' }),
    h('div', { class: 'chips' }, [1, 2, 4, 8].map((v) => h('button', { type: 'button', onclick: () => setH(v), text: v + 'h' }))));
  const summary = h('textarea', { id: 'sm', maxlength: '500', placeholder: '예: 프레임 MA3-01 제작도 12매 완료, 구동부 BOM 정리' });
  let prog = editRow && editRow.progress !== null ? editRow.progress : null;
  const pOut = h('output', { text: prog === null ? '미입력' : prog + '%' });
  const pIn = h('input', { type: 'range', min: '0', max: '100', step: '5', value: String(prog ?? 0), 'aria-label': '진척률', oninput: (e) => { prog = Number(e.target.value); pOut.textContent = prog + '%'; } });
  const issue = h('textarea', { id: 'is', maxlength: '500', placeholder: '막힌 것, 결정이 필요한 것, 자재·도면 요청' });
  const urgent = h('input', { type: 'checkbox', id: 'ur' });
  const tomorrow = h('input', { type: 'text', id: 'tm', maxlength: '300', placeholder: '예: 승인도 송부, 프레임 발주' });
  const save = h('button', { class: 'btn wide', type: 'submit', text: editRow ? '고친 내용 저장' : '일보 저장' });

  if (editRow) {
    sel.value = editRow.project_code; summary.value = editRow.summary; issue.value = editRow.issue || '';
    urgent.checked = !!editRow.urgent; tomorrow.value = editRow.tomorrow || '';
  }
  const dateSeg = h('div', { class: 'seg', role: 'group', 'aria-label': '날짜' },
    [[today, '오늘 ' + fmtDate(today)], [yday, '어제 ' + fmtDate(yday)]].map(([v, l]) => h('button', {
      type: 'button', class: v === date ? 'on' : '', text: l,
      onclick: (e) => { date = v; for (const b of dateSeg.children) b.classList.toggle('on', b === e.currentTarget); },
    })));

  const form = h('form', {
    class: 'card',
    onsubmit: async (e) => {
      e.preventDefault();
      if (!sel.value) return toast('프로젝트를 골라 주세요');
      if (!kind) return toast('작업 구분을 골라 주세요');
      if (!summary.value.trim()) return toast('한 일을 한 줄 적어 주세요');
      const body = { work_date: date, project_code: sel.value, kind, hours, summary: summary.value.trim(), progress: prog, issue: issue.value.trim() || null, urgent: urgent.checked && !!issue.value.trim(), tomorrow: tomorrow.value.trim() || null };
      save.disabled = true;
      try {
        if (editRow) await api.patch('work_reports', { id: 'eq.' + editRow.id }, body);
        else await api.post('work_reports', body);
        toast('저장했습니다'); viewToday();
      } catch (err) { toast(errText(err)); save.disabled = false; }
    },
  },
    h('h2', { text: editRow ? '일보 고치기' : '오늘 한 일 적기' }),
    editRow ? null : h('p', { class: 'muted small lead', text: '프로젝트별로 한 일과 시간을 적습니다. 오늘과 어제 것만 쓰고 고칠 수 있습니다.' }),
    dateSeg,
    h('label', { class: 'f', for: 'pj', text: '프로젝트' }), sel,
    h('label', { class: 'f', text: '작업 구분' }), kinds,
    h('label', { class: 'f', text: '시간' }), hoursBox,
    h('label', { class: 'f', for: 'sm', text: '한 일 (한 줄)' }), summary,
    h('label', { class: 'f' }, '내 담당분 진척률 ', h('span', { class: 'opt', text: '(선택)' })), h('div', { class: 'range' }, pIn, pOut),
    h('label', { class: 'f', for: 'is' }, '문제·요청 ', h('span', { class: 'opt', text: '(있을 때만 — 전무님 화면에 바로 뜹니다)' })), issue,
    h('label', { class: 'check' }, urgent, '급함 (오늘 안에 결정 필요)'),
    h('label', { class: 'f', for: 'tm' }, '내일 할 일 ', h('span', { class: 'opt', text: '(선택)' })), tomorrow,
    save,
    editRow ? h('button', { class: 'btn ghost wide', type: 'button', onclick: () => viewToday(), text: '취소' }) : null);

  // 오늘·어제 기록
  const list = h('section', { class: 'card' });
  for (const d of [today, yday]) {
    const day = rows.filter((r) => r.work_date === d);
    const total = day.reduce((s, r) => s + Number(r.hours), 0);
    list.append(h('div', { class: 'sum' }, h('span', { text: (d === today ? '오늘 ' : '어제 ') + fmtDate(d) }), h('b', { text: fmtH(total) + 'h' })));
    if (!day.length) list.append(h('p', { class: 'muted small', text: d === today ? '아직 적은 일보가 없습니다.' : '기록 없음' }));
    else list.append(h('div', {}, day.map((r) => entry(r, true))));
  }
  put(app, form, list);
  if (editRow) form.scrollIntoView({ block: 'start' });
}
function entry(r, editable) {
  return h('div', { class: 'entry' },
    h('div', { class: 'p' }, h('span', { class: 'tag', text: r.kind }), projName(r.project_code)),
    h('div', { class: 'h', text: fmtH(r.hours) + 'h' + (r.progress !== null ? ` · ${r.progress}%` : '') }),
    h('div', { class: 's', text: r.summary }),
    r.issue ? h('div', { class: 'i' }, r.urgent ? h('span', { class: 'tag bad', text: '급함' }) : null, r.issue) : null,
    r.tomorrow ? h('div', { class: 's muted small', text: '내일: ' + r.tomorrow }) : null,
    editable ? h('div', { class: 'a' },
      h('button', { class: 'linkbtn', onclick: () => viewToday(r), text: '고치기' }),
      h('button', { class: 'linkbtn', onclick: async () => { if (!(await confirmBox('이 일보를 지울까요?'))) return; try { await api.del('work_reports', { id: 'eq.' + r.id }); toast('지웠습니다'); viewToday(); } catch (e) { toast(errText(e)); } }, text: '지우기' })) : null);
}
// 브라우저 confirm 대신 쓰는 확인 상자
function confirmBox(text) {
  return new Promise((res) => {
    const d = h('dialog', {}, h('p', { text }), h('div', { class: 'row' },
      h('button', { class: 'btn ghost', onclick: () => { d.close(); res(false); }, text: '취소' }),
      h('button', { class: 'btn danger', onclick: () => { d.close(); res(true); }, text: '지우기' })));
    document.body.append(d); d.addEventListener('close', () => d.remove()); d.showModal();
  });
}

// ---------- 내가 쓴 일보 (최근 14일) ----------
async function viewMine() {
  const my = turn, from = kstDate(-13);
  const rows = await api.get('work_reports', { select: '*', user_id: 'eq.' + me.id, work_date: 'gte.' + from, order: 'work_date.desc,created_at.asc' });
  if (my !== turn) return;
  const total = rows.reduce((s, r) => s + Number(r.hours), 0);
  const byProj = {};
  for (const r of rows) byProj[r.project_code] = (byProj[r.project_code] || 0) + Number(r.hours);
  const card = h('section', { class: 'card' },
    h('h2', { text: '내가 쓴 일보 (최근 14일)' }),
    h('p', { class: 'muted small lead', text: '내가 쓴 일보와 프로젝트별 투입 시간입니다.' }),
    h('p', { class: 'muted small', text: `합계 ${fmtH(total)}h (${fmtH(total / 8)} M/D)` }),
    Object.entries(byProj).sort((a, b) => b[1] - a[1]).map(([c, v]) => h('div', { class: 'sum small' }, h('span', { text: projName(c) }), h('span', { text: fmtH(v) + 'h' }))));
  const days = [...new Set(rows.map((r) => r.work_date))];
  const list = h('section', { class: 'card' }, days.length ? days.map((d) => [
    h('div', { class: 'sum' }, h('span', { text: fmtDate(d) }), h('b', { text: fmtH(rows.filter((r) => r.work_date === d).reduce((s, r) => s + Number(r.hours), 0)) + 'h' })),
    h('div', {}, rows.filter((r) => r.work_date === d).map((r) => entry(r, false)))]) : h('p', { class: 'muted', text: '기록이 없습니다.' }));
  put(app, card, list);
}

// ---------- 직원 일보 확인 (관리자) ----------
async function viewAdmin(date = kstDate(0)) {
  const my = turn;
  const [people, rows] = await Promise.all([
    api.get('profiles', { select: 'id,email,name,role,created_at', order: 'name.asc' }),
    api.get('work_reports', { select: '*', work_date: 'eq.' + date, order: 'created_at.asc' }),
  ]);
  if (my !== turn) return;
  // 일보 대상은 직원(staff). 관리자는 일보를 쓴 날만 목록에 나온다.
  const staff = people.filter((p) => p.role === 'staff' || (p.role === 'admin' && rows.some((r) => r.user_id === p.id)));
  const pending = people.filter((p) => !ok(p));
  const done = staff.filter((p) => rows.some((r) => r.user_id === p.id));
  const issues = rows.filter((r) => r.issue);
  const dIn = h('input', { type: 'date', value: date, max: kstDate(0), 'aria-label': '날짜', onchange: (e) => e.target.value && viewAdmin(e.target.value) });

  const head = h('section', {},
    h('div', { class: 'row' }, h('h2', { text: '직원 일보 확인' }), dIn),
    h('p', { class: 'muted small lead', text: '직원이 낸 일보와 문제·요청, 아직 안 낸 사람을 날짜별로 봅니다. 새 직원의 가입 승인도 여기서 합니다.' }),
    h('div', { class: 'kpis' },
      h('div', { class: 'kpi' }, h('div', { class: 'l', text: '제출' }), h('div', { class: 'v', text: `${done.length}/${staff.length}` })),
      h('div', { class: 'kpi' + (issues.length ? ' bad' : '') }, h('div', { class: 'l', text: '문제·요청' }), h('div', { class: 'v', text: String(issues.length) })),
      h('div', { class: 'kpi' }, h('div', { class: 'l', text: '총 투입' }), h('div', { class: 'v', text: fmtH(rows.reduce((s, r) => s + Number(r.hours), 0)) + 'h' }))));

  const iss = issues.length ? h('section', { class: 'card' }, h('h3', { text: '문제·요청' }), issues.map((r) => {
    const p = people.find((x) => x.id === r.user_id) || {};
    return h('div', { class: 'entry' }, h('div', { class: 'p', text: (p.name || p.email || '') + ' · ' + projName(r.project_code) }), h('div', {}), h('div', { class: 'i' }, r.urgent ? h('span', { class: 'tag bad', text: '급함' }) : null, r.issue));
  })) : null;

  const who = h('section', { class: 'card' }, h('h3', { text: '직원별' }), staff.map((p) => {
    const mine = rows.filter((r) => r.user_id === p.id);
    const t = mine.reduce((s, r) => s + Number(r.hours), 0);
    return h('div', { class: 'who-row' + (mine.length ? '' : ' miss') },
      h('div', { class: 'hd' }, h('span', { class: 'nm', text: (p.name || p.email) }), h('span', { class: 'small', text: mine.length ? fmtH(t) + 'h' : '미제출' })),
      mine.map((r) => entry(r, false)));
  }));

  const pend = pending.length ? h('section', { class: 'card' }, h('h3', { text: '가입 승인 대기' }), pending.map((p) => h('div', { class: 'who-row' },
    h('div', { class: 'hd' }, h('span', { class: 'nm', text: (p.name || '(이름 없음)') + ' · ' + p.email })),
    h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => setRole(p, 'staff'), text: '직원으로 승인' }),
      h('button', { class: 'btn ghost', onclick: () => setRole(p, 'admin'), text: '관리자로' }))))) : null;

  put(app, head, pend, iss, who);
  async function setRole(p, role) {
    try { await api.patch('profiles', { id: 'eq.' + p.id }, { role }); toast((p.name || p.email) + ' 승인'); viewAdmin(date); } catch (e) { toast(errText(e)); }
  }
}

// ---------- 시작 ----------
applyMode();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => {});
(async () => {
  try {
    const kind = await auth.fromUrl();   // 메일 확인·비밀번호 재설정 링크로 들어온 경우
    if (kind === 'recovery') return viewSetPassword();
  } catch (e) { toast(errText(e)); }
  route();
})();
