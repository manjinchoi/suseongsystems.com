// 업무 메뉴(ERP): 긴급 현황, 메뉴별 화면, 업무 도구, 권한 관리.
// 자료는 모두 로그인 뒤 Supabase에서 읽는다. 무엇이 보이는지는 DB의 행 수준 보안(RLS)이 정하고,
// 여기서 메뉴를 숨기는 것은 화면 정리일 뿐이다. 이 파일에 고객명·금액을 적지 않는다.
import { api } from './sb.js';
import { MENU, ST } from './menu.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DAY = 864e5;
const HOL = ['2026-12-25', '2027-01-01'];   // 기한선에 쉬는 날로 칠할 공휴일
const STAGE = { lead: '문의·검토', quote: '견적 작성', submitted: '견적 제출', nego: '협상', won: '수주', design: '설계', build: '제작', install: '설치·시운전', accept: '검수·정산', as: 'A/S', hold: '보류', lost: '실주', closed: '종료' };
const KIND = {
  app: ['이 앱 안에서 사용', '회사 로그인으로 보호됩니다.'],
  claude: ['Claude 계정으로 여는 도구', '회사 로그인과 별개입니다. Claude에서 공유받은 계정만 열립니다.'],
  public: ['로그인 없이 열리는 화면', '주소를 아는 사람은 화면을 열 수 있습니다. 자료는 각자 PC의 폴더에만 저장됩니다.'],
  pc: ['회사 PC에서 실행하는 프로그램', '설치된 PC에서만 실행됩니다. 여기서는 실행할 수 없습니다.'],
};
const SUB = {};
MENU.forEach((m) => m.subs.forEach((s) => { SUB[s.id] = { ...s, m }; }));
const GRANT = MENU.filter((m) => m.id !== 'home' && m.id !== 'admin');

const empty = () => ({ loaded: 0, projects: [], alerts: [], finance: {}, intake: [], tools: [], roles: [], staff: [], people: [], prices: null, designers: null, meta: null });
let D = empty();
let me = null, usable = false, preview = '', page = 'home', query = '', toast = () => {}, root = null;

export const isErp = () => usable;
export const erpHash = () => (location.hash.startsWith('#e/') ? location.hash.slice(3) : '');
export function resetErp() { D = empty(); me = null; usable = false; preview = ''; query = ''; $('#side').replaceChildren(); $('#dock').replaceChildren(); showNav(false); if ($('#sheet').open) $('#sheet').close(); }

// ---------- 권한 (화면 표시용) ----------
const role = () => D.roles.find((r) => r.id === (preview || D.staff.find((s) => s.user_id === me.id)?.role_id));
const boss = () => me?.role === 'admin' && !preview;
const can = (id) => boss() || id === 'home' || (id !== 'admin' && !!role()?.menus.includes(id));
const money = () => boss() || !!role()?.money;
const fin = (id) => (money() ? D.finance[id] : undefined);

// 역할이 있는 직원과 관리자에게만 메뉴를 연다. DB에 표가 아직 없으면 조용히 끄고 일보는 그대로 쓴다.
export async function initErp(profile, onToast) {
  me = profile; toast = onToast;
  try {
    [D.roles, D.staff] = await Promise.all([api.get('erp_roles', { select: '*', order: 'sort.asc' }), api.get('erp_staff', { select: 'user_id,role_id' })]);
    usable = me.role === 'admin' || !!role();
  } catch (e) { if (e.status === 401) throw e; usable = false; }
  return usable;
}

let loading = null;
function load() {
  loading = loading || (async () => {
    const all = (t, q = {}) => api.get(t, { select: '*', ...q });
    const [projects, alerts, finance, intake, tools, meta, roles, staff] = await Promise.all([
      all('erp_projects'), all('erp_alerts'), all('erp_finance'), all('erp_intake'), all('erp_tools', { order: 'sort.asc' }), all('erp_meta'),
      all('erp_roles', { order: 'sort.asc' }), all('erp_staff'),
    ]);
    Object.assign(D, { projects, alerts, intake, tools, roles, staff, meta: meta.find((m) => m.id === 'sync') || null, loaded: Date.now() });
    D.finance = Object.fromEntries(finance.map((f) => [f.project_id, f]));
    if (me.role === 'admin') D.people = await api.get('profiles', { select: 'id,email,name,role', order: 'name.asc' });
  })().finally(() => { loading = null; });
  return loading;
}

// ---------- 날짜 ----------
const today = () => ms(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()));
const ms = (s) => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(s || ''); return m ? Date.UTC(m[1], m[2] - 1, m[3]) : null; };
const left = (s) => { const t = ms(s); return t === null ? null : Math.round((t - today()) / DAY); };
const md = (s) => { const t = ms(s); if (t === null) return ''; const d = new Date(t); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${'일월화수목금토'[d.getUTCDay()]})`; };
const rest = (t) => [0, 6].includes(new Date(t).getUTCDay()) || HOL.includes(new Date(t).toISOString().slice(0, 10));
const dtxt = (n) => (n < 0 ? `${-n}일 지남` : n === 0 ? '오늘' : `D-${n}`);
const won = (n) => (n === null || n === undefined ? '' : Math.abs(n) >= 1e8 ? (n / 1e8).toFixed(2).replace(/\.?0+$/, '') + '억' : Math.round(n / 1e4).toLocaleString() + '만');

// ---------- 긴급 판정: 올려 둔 카드 + 기한이 지났거나 2주 안인 프로젝트 ----------
const live = (p) => !['closed', 'lost', 'hold'].includes(p.stage);
const menuOf = (p) => (['lead', 'quote'].includes(p.stage) ? 'sales-quote' : ['submitted', 'nego'].includes(p.stage) ? 'sales-track' : p.stage === 'design' ? 'design-rev' : 'proj-plan');
const seen = (p) => boss() || (['won', 'design', 'build', 'install', 'accept', 'as', 'closed'].includes(p.stage) ? ['proj', 'design', 'buy', 'site', 'fin'].some(can) : can('sales'));
const projects = () => D.projects.filter(seen);
function urgent() {
  const has = new Set(D.alerts.flatMap((a) => [a.project_id, ...a.items.map((i) => i.projectId)]));
  const auto = projects().filter((p) => live(p) && !has.has(p.id)).flatMap((p) => {
    const due = pdue(p);
    return due && left(due) <= 14 ? [{ id: 'auto-' + p.id, sub: menuOf(p), project_id: p.id, short: p.name.slice(0, 10), name: p.name, due, due_label: p.deadline_label || '현황판 기한', todo: '현황판에 적힌 기한입니다. 진행 상태를 확인하세요.', why: '', items: [], auto: true }] : [];
  });
  return [...D.alerts.filter((a) => a.status !== 'done' && (!a.money || money())), ...auto]
    .filter((a) => SUB[a.sub] && can(SUB[a.sub].m.id) && (left(a.due) === null || left(a.due) <= 14))
    .sort((a, b) => (left(a.due) ?? 99) - (left(b.due) ?? 99));
}
const tone = (n) => (n === null ? '' : n < 0 ? 'od' : n <= 3 ? 'near' : '');

// ---------- 프로젝트 목록 ----------
const LIST = {
  dated: ['기한이 적힌 프로젝트', (p) => live(p) && (p.next_due || p.deadline)],
  quote: ['작성 중·송부 전 견적', (p) => ['lead', 'quote'].includes(p.stage)],
  issues: ['미결 사항이 남은 견적', (p) => ['lead', 'quote', 'submitted', 'nego'].includes(p.stage) && p.issue_count > 0],
  est: ['추정 단가로 낸 견적', (p) => p.est && ['quote', 'submitted', 'nego'].includes(p.stage)],
  track: ['회신을 기다리는 견적', (p) => ['submitted', 'nego'].includes(p.stage)],
  won: ['수주 후 진행 중', (p) => ['won', 'design', 'build', 'install', 'accept'].includes(p.stage)],
  run: ['수주 후 진행 중', (p) => ['won', 'design', 'build', 'install'].includes(p.stage)],
  change: ['추가금·범위 협의가 있는 건', (p) => p.change],
  design: ['설계 중', (p) => p.stage === 'design'],
  bill: ['검수·정산 단계', (p) => p.stage === 'accept'],
};
function pdue(p) { return [p.next_due, p.deadline].filter((d) => ms(d) !== null).sort()[0] || ''; }
function table(ps) {
  const f = money();
  ps = [...ps].sort((a, b) => (pdue(a) || '9').localeCompare(pdue(b) || '9') || (b.last_activity || '').localeCompare(a.last_activity || ''));
  return `<div class="box"><table class="tb"><thead><tr><th>프로젝트</th><th>거래처</th><th>단계</th><th>기한</th><th>최근 기록</th>${f ? '<th class="r">금액(VAT 별도)</th>' : ''}</tr></thead><tbody>${ps.map((p) => {
    const d = pdue(p);
    return `<tr><td><button data-p="${esc(p.id)}">${esc(p.name)}</button></td><td>${esc(p.client)}</td><td class="nw">${esc(STAGE[p.stage] || '미정')}</td><td class="nw"${d ? ' data-l="기한"' : ''}>${d ? `${md(d)} ${live(p) ? dtxt(left(d)) : ''}` : ''}</td><td class="nw"${p.last_activity ? ' data-l="기록"' : ''}>${md(p.last_activity)}</td>${f ? `<td class="r">${won(fin(p.id)?.amount)}</td>` : ''}</tr>`;
  }).join('')}</tbody></table></div>`;
}

// ---------- 긴급 카드와 기한선 ----------
function card(a) {
  const n = left(a.due), t = tone(n), s = SUB[a.sub];
  return `<article class="ec" id="c-${esc(a.id)}"><header><div><a href="#e/${s.id}">${esc(s.m.t)} › ${esc(s.t)}</a><h3>${esc(a.name)}</h3></div>
  <div class="dd ${t}">${n === null ? '<small>기한 없음</small>' : `${t === 'near' ? `<mark>${dtxt(n)}</mark>` : dtxt(n)}<small>${md(a.due)} ${esc(a.due_label)}</small>`}</div></header>
  <p class="do">${esc(a.todo)}</p>${a.items.length ? `<ul>${a.items.map((i) => `<li><button data-p="${esc(i.projectId)}">${esc(i.t)}</button></li>`).join('')}</ul>` : `<p class="why">${esc(a.why)}</p>`}
  <footer>${a.project_id && D.projects.some((p) => p.id === a.project_id) ? `<button class="eb" data-p="${esc(a.project_id)}">자세히</button>` : ''}${a.auto || preview ? '' : `<button class="eb q" data-done="${esc(a.id)}">처리함</button>`}</footer></article>`;
}
const lane = (t, sub, xs, c = '') => (xs.length ? `<section class="lane ${c}"><div class="lh"><h2>${t} ${xs.length}건</h2><span class="s m">${sub}</span></div><div class="cards">${xs.map(card).join('')}</div></section>` : '');
function lanes(u) {
  const L = (a) => left(a.due);
  return lane('3일 안', '오늘 정하거나 보내야 할 일', u.filter((a) => L(a) !== null && L(a) >= 0 && L(a) <= 3), 'first')
    + lane('기한 지남', '이미 끝냈으면 처리함을 누르세요', u.filter((a) => L(a) !== null && L(a) < 0))
    + lane('2주 안', '지금 시작해야 맞출 수 있는 일', u.filter((a) => L(a) > 3))
    + lane('날짜는 없지만 급함', '계약·돈·고객 신뢰가 걸린 일', u.filter((a) => L(a) === null));
}
const narrow = () => matchMedia('(max-width: 899px)').matches;
const dense = () => matchMedia('(min-width: 900px) and (pointer: fine)').matches;   // erp.css의 촘촘한 화면과 같은 조건
function chart(u) {
  const xs = u.filter((a) => left(a.due) !== null); if (!xs.length) return '';
  const m = narrow(), W = root.clientWidth - 2, dn = dense(), ov = m ? 114 : dn ? 108 : 136, kw = m ? 0 : dn ? 84 : 104, rh = dn ? 24 : 30;
  const dw = (W - ov - kw) / 15, t0 = today();
  const days = [...Array(15)].map((_, i) => t0 + i * DAY), step = m ? 3 : dw < 38 ? 2 : 1;
  // CSP가 style 속성을 막으므로 위치는 data-css에 적고 화면에 넣은 뒤 스크립트로 옮긴다
  const mk = (a, c, css = '') => `<button class="mk ${tone(left(a.due))} ${c}" data-css="${css}" data-go="${esc(a.id)}" title="${esc(a.name)}"><b>${esc(a.short)}</b></button>`;
  const rows = MENU.map((M) => {
    const r = xs.filter((a) => SUB[a.sub].m === M); if (!r.length) return '';
    const ends = [];
    const pos = r.filter((a) => left(a.due) >= 0).map((a) => {
      const w = [...a.short].reduce((s, c) => s + (c.charCodeAt(0) > 255 ? (dn ? 12 : 13) : (dn ? 7 : 8)), 0) + 22, x = left(a.due) * dw + 4, L = x + w > dw * 15;
      const s = L ? x + 14 - w : x; let k = ends.findIndex((e) => e.every(([p, q]) => s > q || s + w < p)); if (k < 0) { k = ends.length; ends.push([]); } ends[k].push([s, s + w]);
      return mk(a, L ? 'l' : '', `top:${(dn ? 5 : 8) + k * rh}px;` + (L ? `right:${dw * 15 - x - 12}px` : `left:${x}px`));
    }).join('');
    return `<div class="tr"><div class="k">${M.t}</div><div class="ov">${r.filter((a) => left(a.due) < 0).map((a) => mk(a, '')).join('')}</div><div class="ds" data-css="min-height:${Math.max(1, ends.length) * rh + (dn ? 8 : 14)}px">${days.map((t) => `<i class="${rest(t) ? 'r' : ''}"></i>`).join('')}${pos}</div></div>`;
  }).join('');
  return `<section class="tc" data-css="--ov:${ov}px" aria-label="메뉴별 기한선"><div class="tr h"><div class="k">메뉴</div><div class="ov">기한 지남</div><div class="ds">${days.map((t, i) => `<span>${i === 0 ? '오늘' : i % step ? '' : `${new Date(t).getUTCMonth() + 1}/${new Date(t).getUTCDate()}`}</span>`).join('')}</div></div>${rows}</section>`;
}

// ---------- 화면 ----------
function vHome() {
  const u = urgent(), near = u.filter((a) => left(a.due) !== null && left(a.due) >= 0 && left(a.due) <= 3).length, od = u.filter((a) => left(a.due) !== null && left(a.due) < 0).length;
  const none = MENU.filter((m) => m.id !== 'home' && can(m.id) && !u.some((a) => SUB[a.sub].m === m));
  const why = { site: '제작·현장 자료가 아직 들어오지 않아 급한 일이 있어도 여기 안 뜹니다', design: '기한이 잡힌 도면 송부 없음', buy: '기한이 잡힌 발주 없음', admin: '기한이 있는 항목 없음', fin: '기한이 지난 청구 없음', sales: '급한 견적 없음', proj: '급한 계약 없음' };
  const at = D.meta?.board_at, old = at ? Math.floor((Date.now() - Date.parse(at)) / DAY) : 0;
  return `<div class="hd"><h1>${near ? `3일 안에 끝낼 일 ${near}건` : '3일 안에 끝낼 일 없음'}${od ? `, 기한 지난 일 ${od}건` : ''}</h1><p class="m">기한이 지났거나 2주 안인 일, 날짜가 없어도 계약·돈이 걸린 일만 보여 줍니다.</p></div>`
    + (old >= 2 ? `<p class="en">현황판 자료를 가져온 지 ${old}일 지났습니다. 그 뒤에 바뀐 내용은 빠져 있습니다.</p>` : '')
    + chart(u) + (lanes(u) || '<p class="en">지금 급한 일이 없습니다.</p>')
    + (none.length ? `<section class="lane"><div class="lh"><h2>카드가 없는 메뉴</h2></div><div class="quiet">${none.map((m) => `<div><a href="#e/${m.id}"><b>${m.t}</b></a><br><span class="m">${why[m.id]}</span></div>`).join('')}</div></section>` : '');
}
const chip = (s) => `<span class="st ${s.s === 'on' || s.s === 'link' ? 'on' : ''}">${ST[s.s]}</span>`;
function vMenu(m) {
  const u = urgent().filter((a) => SUB[a.sub].m === m);
  return `<div class="hd"><h1>${m.t}</h1></div><ul class="subs">${m.subs.map((s) => { const n = u.filter((a) => a.sub === s.id).length; return `<li><a href="#e/${s.id}"><div><h3>${s.t}</h3><p>${esc(s.d)}</p></div><div class="er">${n ? `<span class="n" aria-label="긴급 ${n}건">${n}</span>` : ''}${chip(s)}</div></a></li>`; }).join('')}</ul>` + lanes(u);
}
function vStages() {
  const ps = projects(), c = (k) => ps.filter((p) => p.stage === k).length, ks = Object.keys(STAGE).filter(c), mx = Math.max(...ks.map(c), 1);
  return `<section class="lane"><div class="lh"><h2>고객 프로젝트 ${ps.length}건의 단계</h2></div><div class="bars">${ks.map((k) => `<a href="#e/stage-${k}" class="${['hold', 'lost', 'closed'].includes(k) ? 'off' : ''}"><span>${STAGE[k]}</span><span><i data-css="width:${c(k) / mx * 100}%"></i></span><b>${c(k)}</b></a>`).join('')}</div></section>`;
}
const openTool = (t, c = '') => (t.url ? `<a class="eb ${c}" href="${esc(t.url)}" target="_blank" rel="noopener noreferrer">${esc(t.name)} 열기</a>` : '');
function vTools() {
  const ts = D.tools.filter((t) => can(t.menu));
  return Object.keys(KIND).map((k) => {
    const xs = ts.filter((t) => t.kind === k); if (!xs.length) return '';
    return `<section class="lane"><div class="lh"><h2>${KIND[k][0]} ${xs.length}개</h2><span class="s m">${KIND[k][1]}</span></div><ul class="subs">${xs.map((t) => `<li class="tl"><div><h3>${esc(t.name)}</h3><p>${esc(t.note)}</p></div>${k === 'app' && SUB[t.sub] ? `<a class="eb" href="#e/${t.sub}">바로 가기</a>` : openTool(t)}</li>`).join('')}</ul></section>`;
  }).join('') || '<p class="en">지금 역할에 연결된 도구가 없습니다.</p>';
}
function vSub(s) {
  const L = LIST[s.list], tools = D.tools.filter((t) => t.sub === s.id && t.kind !== 'app' && can(t.menu));
  let h = `<div class="hd"><a class="s" href="#e/${s.m.id}">${s.m.t}</a><div class="er"><h1>${s.t}</h1>${chip(s)}</div><p class="m">${esc(s.d)}</p></div>`;
  if (s.view === 'roles') return h + vRoles();
  if (s.view === 'tools') return h + vTools();
  if (s.view === 'prices' || s.view === 'designers') return h + lanes(urgent().filter((a) => a.sub === s.id)) + `<section class="lane" id="ref">${vRef(s.view)}</section>`;
  if (s.view === 'daily') return h + `<ul class="subs">${DAILY.filter((d) => boss() || d[0] !== 'admin').map(([k, t, d]) => `<li class="tl"><div><h3>${t}</h3><p>${d}</p></div><button class="eb" data-tab-go="${k}">열기</button></li>`).join('')}</ul>`;
  if (tools.length) h += `<div class="er">${tools.map((t, i) => openTool(t, i ? '' : 'p')).join('')}</div>${tools.map((t) => (t.kind === 'pc' ? `<p class="en"><b>${esc(t.name)}</b> ${esc(t.note)}</p>` : '')).join('')}`;
  h += lanes(urgent().filter((a) => a.sub === s.id));
  if (s.view === 'stages') h += vStages();
  if (s.view === 'intake') h += `<section class="lane"><div class="lh"><h2>등록을 기다리는 새 폴더 ${D.intake.length}건</h2><span class="s m">거래처 폴더에 새로 생겼지만 프로젝트로 등록되지 않은 건</span></div>${D.intake.length ? `<ul class="subs">${D.intake.map((i) => `<li class="tl"><div><h3>${esc(i.title)}</h3><p>${esc(i.body)}</p></div></li>`).join('')}</ul>` : ''}</section>`;
  if (L) { const ps = projects().filter(L[1]); h += `<section class="lane"><div class="lh"><h2>${L[0]} ${ps.length}건</h2></div>${ps.length ? table(ps) : '<p class="en">해당하는 프로젝트가 없습니다.</p>'}</section>`; }
  if (s.f) h += `<section class="lane"><div class="lh"><h2>${s.s === 'p2' ? '2차' : '1차'} 제작 때 넣을 항목</h2><span class="s m">입력 화면은 아직 없습니다</span></div><ul class="flds">${s.f.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>`;
  return h;
}
// 업무 일보 화면 3개. 이름은 index.html의 #tabs와 같게 둔다
const DAILY = [['admin', '직원 일보 확인', '직원이 낸 일보, 문제·요청, 안 낸 사람, 가입 승인'], ['today', '일보 쓰기', '오늘 내가 한 일을 프로젝트별로 적기'], ['mine', '내가 쓴 일보', '최근 14일 동안 내가 쓴 일보와 투입 시간']];
// 이미 회사 DB에 있던 표(구매단가, 외주 설계자)는 여기서 바로 찾는다
const REF = {
  prices: { q: { select: 'id,category,item,maker,model,spec,unit_price,unit,vendor,purchased_on,basis', order: 'category.asc,item.asc' }, hint: '품목, 메이커, 형번',
    head: '<th>품목</th><th>메이커·형번</th><th class="r">단가</th><th>구매처</th><th>기준일</th>',
    row: (x) => `<td><b>${esc(x.item)}</b><br><span class="s m">${esc(x.spec)}</span></td><td>${esc([x.maker, x.model].filter(Boolean).join(' '))}</td><td class="r">${x.unit_price === null ? '' : `${Number(x.unit_price).toLocaleString()}원${x.unit ? '/' + esc(x.unit) : ''}`}</td><td>${esc(x.vendor)}</td><td class="nw">${esc(x.purchased_on)} ${esc(x.basis)}</td>` },
  designers: { q: { select: 'id,name,form,field,tools,career_years,region,phone,email', order: 'name.asc' }, hint: '이름, 분야, 툴, 지역',
    head: '<th>설계자</th><th>분야</th><th>툴</th><th>지역</th><th>연락처</th>',
    row: (x) => `<td><b>${esc(x.name)}</b><br><span class="s m">${esc([x.form, x.career_years ? `경력 ${x.career_years}년` : ''].filter(Boolean).join(' · '))}</span></td><td>${esc(x.field)}</td><td>${esc(x.tools)}</td><td>${esc(x.region)}</td><td>${esc(x.phone)}<br>${esc(x.email)}</td>` },
};
let refQ = '';
function refList(k) {
  const q = refQ.trim().toLowerCase(), xs = D[k].filter((x) => !q || Object.values(x).join(' ').toLowerCase().includes(q));
  return `<p class="s m">${xs.length}건${xs.length > 60 ? ' 중 60건 표시. 검색어로 좁혀 주세요.' : ''}</p>${xs.length ? `<div class="box scroll"><table class="tb ref"><thead><tr>${REF[k].head}</tr></thead><tbody>${xs.slice(0, 60).map((x) => `<tr>${REF[k].row(x)}</tr>`).join('')}</tbody></table></div>` : '<p class="en">맞는 항목이 없습니다.</p>'}`;
}
function vRef(k) {
  if (!D[k]) { api.get(k, REF[k].q).then((r) => { D[k] = r; }, () => { D[k] = []; toast('자료를 불러오지 못했습니다.'); }).then(() => { if (SUB[page]?.view === k) draw(); }); return '<p class="m">불러오는 중입니다.</p>'; }
  return `<input class="tx" id="rq" data-fk="rq" type="search" data-ref="${k}" placeholder="${REF[k].hint}로 찾기" aria-label="${REF[k].hint}로 찾기" value="${esc(refQ)}"><div id="rl">${refList(k)}</div>`;
}

// ---------- 권한 관리 (관리자) ----------
function vRoles() {
  if (me.role !== 'admin') return '';
  const box = (x, k, on, t) => `<label class="ck"><input type="checkbox" data-role="${esc(x.id)}" data-perm="${k}" data-fk="${esc(x.id)}-${k}" ${on ? 'checked' : ''} aria-label="${esc(x.name)} ${t}"><span>${t}</span></label>`;
  const of = (p) => D.staff.find((s) => s.user_id === p.id)?.role_id || '';
  const ok = D.people.filter((p) => ['staff', 'admin'].includes(p.role)), wait = D.people.filter((p) => !['staff', 'admin'].includes(p.role));
  const nm = (p) => esc(p.name || p.email);
  return `${wait.length ? `<section class="lane"><div class="lh"><h2>가입 승인 대기 ${wait.length}명</h2></div><ul class="subs">${wait.map((p) => `<li class="pr"><span>${nm(p)}<small>${esc(p.email)}</small></span><button class="eb p" data-ok="${esc(p.id)}">직원으로 승인</button></li>`).join('')}</ul></section>` : ''}
  <section class="lane"><div class="lh"><h2>사람별 역할 ${ok.length}명</h2><span class="s m">역할이 없는 직원은 업무 일보만 씁니다.</span></div>
  <ul class="subs">${ok.map((p) => `<li class="pr"><span>${nm(p)}<small>${esc(p.email)}</small></span>${p.role === 'admin' ? '<span class="st on">관리자 · 전체 열람</span>' : `<select data-staff="${esc(p.id)}" data-fk="s-${esc(p.id)}" aria-label="${nm(p)} 역할"><option value="">역할 없음(일보만)</option>${D.roles.map((x) => `<option value="${esc(x.id)}" ${x.id === of(p) ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select><button class="eb q" data-stop="${esc(p.id)}">사용 중지</button>`}</li>`).join('')}</ul></section>
  <section class="lane"><div class="lh"><h2>역할별로 보이는 메뉴</h2><span class="s m">누르면 바로 저장됩니다. 홈은 모든 역할에 보이고, 관리 메뉴는 관리자만 씁니다.</span></div>
  <ul class="subs">${D.roles.map((x) => { const n = D.staff.filter((s) => s.role_id === x.id).length; return `<li class="rl"><div class="er"><h3>${esc(x.name)}</h3><span class="s m">${n}명</span><span class="sp"></span><button class="eb q" data-pv="${esc(x.id)}">미리 보기</button>${n ? '' : `<button class="eb q" data-rdel="${esc(x.id)}">삭제</button>`}</div><div class="cks">${GRANT.map((m) => box(x, m.id, x.menus.includes(m.id), m.t)).join('')}${box(x, 'money', x.money, '금액 열람')}</div></li>`; }).join('')}</ul>
  <form class="er" data-form="role"><input id="rn" class="tx" data-fk="rn" maxlength="20" placeholder="새 역할 이름" aria-label="새 역할 이름"><button class="eb">역할 추가</button></form></section>
  <section class="lane"><div class="lh"><h2>실제로 막히는 범위</h2></div><div class="en"><p>꺼진 메뉴의 자료와 금액은 서버에서 보내지 않습니다. 화면에서 숨기는 것과 다릅니다.</p><p>예외는 업무 일보의 프로젝트 선택 목록입니다. 일보를 쓰려면 필요하므로 승인된 직원 모두에게 거래처와 프로젝트 이름이 보입니다.</p></div></section>`;
}
async function save(f, ok) {
  try { await f(); if (ok) toast(ok); } catch (e) { toast(e.status === 401 ? '다시 로그인해 주세요.' : '저장하지 못했습니다. 연결과 권한을 확인하세요.'); }
  try { await load(); } catch { /* 다음 새로고침에서 다시 받는다 */ } draw();
}
const eq = (k, v) => ({ [k]: 'eq.' + v });

// ---------- 그리기 ----------
function vSearch() {
  const q = query.toLowerCase(), ps = projects().filter((p) => [p.name, p.client, p.end_customer].join(' ').toLowerCase().includes(q));
  return `<div class="hd"><h1>'${esc(query)}' 검색 ${ps.length}건</h1></div>${ps.length ? table(ps) : '<p class="en">맞는 프로젝트가 없습니다. 거래처 이름 일부로 다시 찾아 보세요.</p>'}`;
}
function body() {
  const m = SUB[page]?.m.id || (MENU.some((x) => x.id === page) ? page : 'home');
  if (!can(m)) return '<div class="hd"><h1>볼 수 없는 메뉴입니다</h1><p class="m">지금 역할에는 이 메뉴가 열려 있지 않습니다. 필요하면 관리자에게 요청하세요.</p></div>';
  if (query) return vSearch();
  if (SUB[page]) return vSub(SUB[page]);
  if (page.startsWith('stage-') && STAGE[page.slice(6)]) { const k = page.slice(6), ps = projects().filter((p) => p.stage === k); return `<div class="hd"><a class="s" href="#e/home-board">경영 현황</a><h1>${STAGE[k]} ${ps.length}건</h1></div>${ps.length ? table(ps) : ''}`; }
  const M = MENU.find((x) => x.id === page);
  return M && M.id !== 'home' ? vMenu(M) : vHome();
}
function paint(el, html) { el.innerHTML = html; for (const x of el.querySelectorAll('[data-css]')) { x.style.cssText = x.dataset.css; x.removeAttribute('data-css'); } }
function draw() {
  if (!root?.isConnected) return nav();
  const fk = document.activeElement?.dataset?.fk;
  paint(root, (preview ? `<div class="en er"><span class="sp">'${esc(role()?.name)}' 역할로 미리 보는 중입니다.</span><button class="eb" data-pv="">관리자 화면으로</button></div>` : '') + body());
  if (fk) { const f = root.querySelector(`[data-fk="${CSS.escape(fk)}"]`); f?.focus({ preventScroll: true }); }
  const at = D.meta?.board_at;
  $('#asof').textContent = at ? `현황판 ${new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(at))} 기준` : '';
  nav();
}
const ic = (p) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
function showNav(on) { $('#side').hidden = !on; $('#dock').hidden = !on; document.body.classList.toggle('has-erp', on); }
const mode = () => { try { return localStorage.getItem('suseong-mode') || 'auto'; } catch { return 'auto'; } };
export function applyMode() { const m = mode(); if (m === 'light' || m === 'dark') document.documentElement.dataset.mode = m; else delete document.documentElement.dataset.mode; }
function menuHtml(all) {
  const cur = erpHash() ? SUB[page]?.m.id || (page.startsWith('stage-') ? 'home' : page) : '', u = D.loaded ? urgent() : [];
  const at = (id) => (erpHash() && page === id ? 'aria-current="page"' : '');
  // 관리자는 일보 화면을 위쪽 탭 대신 여기서 연다. 직원은 위쪽 탭을 그대로 쓴다
  const tab = erpHash() ? '' : $('#tabs button.on')?.dataset.tab || '';
  const daily = !boss() ? '' : `<button data-tab-go="admin" title="직원 일보 확인">${ic('<path d="M6 4h12v16H6zM9 9h6M9 13h6M9 17h3"/>')}<span>업무 일보</span></button>${all || tab ? `<ul>${DAILY.map(([k, t]) => `<li><button data-tab-go="${k}" ${tab === k ? 'aria-current="page"' : ''}><span>${t}</span></button></li>`).join('')}</ul>` : ''}`;
  return `<nav class="en-nav" aria-label="업무 메뉴">${MENU.filter((m) => can(m.id)).map((m) => {
    const n = m.id === 'home' ? 0 : u.filter((a) => SUB[a.sub].m === m).length;
    return `<a href="#e/${m.id}" ${at(m.id)}>${ic(m.ic)}<span>${m.id === 'home' ? '긴급 현황' : m.t}</span>${n ? `<span class="n" aria-label="긴급 ${n}건">${n}</span>` : ''}</a>${all || cur === m.id ? `<ul>${m.subs.map((s) => `<li><a href="#e/${s.id}" ${at(s.id)}><span>${s.t}</span>${s.s === 'p1' || s.s === 'p2' ? `<span class="dot">${s.s === 'p1' ? '1차' : '2차'}</span>` : ''}</a></li>`).join('')}</ul>` : ''}${m.id === 'home' ? daily : ''}`;
  }).join('')}</nav><div class="set"><div class="s m">밝기</div><div class="eseg">${[['auto', '기기 설정'], ['light', '라이트'], ['dark', '다크']].map(([v, t]) => `<button data-mode="${v}" aria-pressed="${mode() === v}">${t}</button>`).join('')}</div></div>`;
}
export function nav() {
  if (!usable) return showNav(false);
  showNav(true);
  paint($('#side'), menuHtml(false));
  const mine = MENU.filter((m) => can(m.id)).map((m) => m.id), u = D.loaded ? urgent() : [], cur = erpHash() ? SUB[page]?.m.id || (page.startsWith('stage-') ? 'home' : page) : '';
  const tb = ['home', 'sales', 'proj', 'buy', 'fin', 'design', 'site', 'admin'].filter((x) => mine.includes(x)).slice(0, 4);
  paint($('#dock'), tb.map((id) => { const m = MENU.find((x) => x.id === id), n = id === 'home' ? 0 : u.filter((a) => SUB[a.sub].m === m).length; return `<a href="#e/${id}" ${cur === id ? 'aria-current="page"' : ''}>${ic(m.ic)}${id === 'home' ? '긴급' : m.short}${n ? `<span class="n" aria-label="긴급 ${n}건">${n}</span>` : ''}</a>`; }).join('')
    + `<button data-all ${cur && !tb.includes(cur) ? 'aria-current="page"' : ''}>${ic('<path d="M4 7h16M4 12h16M4 17h16"/>')}전체</button>`);
  if ($('#sheet').open && $('#sheet').dataset.kind === 'all') sheetAll();
  return undefined;
}
const X = `<button class="x" data-close aria-label="닫기">${ic('<path d="m6 6 12 12M18 6 6 18"/>')}</button>`;
function sheetAll() { const s = $('#sheet'); s.dataset.kind = 'all'; paint(s, `<div class="dl"><header><h2>전체 메뉴</h2>${X}</header></div>${menuHtml(true)}`); }
function detail(id) {
  const p = D.projects.find((x) => x.id === id); if (!p) return toast('지금 역할로는 볼 수 없는 프로젝트입니다.');
  const f = fin(id), row = (k, v) => (v ? `<dt>${k}</dt><dd>${v}</dd>` : ''), s = $('#sheet');
  s.dataset.kind = 'p';
  paint(s, `<div class="dl"><header><div><span class="s m">${esc(p.client)}${p.end_customer ? ' › ' + esc(p.end_customer) : ''}</span><h2>${esc(p.name)}</h2></div>${X}</header>
  <dl>${row('단계', esc(STAGE[p.stage] || '미정'))}${row('다음 기한', p.next_due ? `${md(p.next_due)} ${dtxt(left(p.next_due))}` : '')}${row('납기·회신', p.deadline ? `${md(p.deadline)} ${esc(p.deadline_label)}` : '')}${row('최근 기록', md(p.last_activity))}${f?.amount ? row('금액', `${won(f.amount)} <span class="m">${esc(f.amount_label)} · VAT 별도</span>`) : ''}</dl>
  ${f?.next_action ? `<section><h3>다음 할 일</h3><p>${esc(f.next_action)}</p></section>` : ''}${f?.health_note ? `<section><h3>주의</h3><p>${esc(f.health_note)}</p></section>` : ''}
  ${f?.issues?.length ? `<section><h3>미결 사항 ${f.issues.length}건</h3><ul class="iss">${f.issues.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></section>` : ''}
  ${f ? '' : '<p class="s m">할 일과 미결 사항에는 금액이 섞여 있어 금액 열람이 허용된 역할에만 보입니다.</p>'}</div>`);
  if (!s.open) s.showModal(); s.scrollTop = 0;
  return undefined;
}

// app.js가 주소(#e/…)를 보고 부른다
export async function viewErp(app) {
  const next = erpHash() || 'home'; if (next !== page) { query = ''; refQ = ''; }
  page = next;
  const box = document.createElement('div'); box.className = 'erp';
  box.innerHTML = '<div class="find"><input class="tx" id="eq" type="search" placeholder="프로젝트·거래처 찾기" aria-label="프로젝트·거래처 찾기"><span id="asof" class="s m"></span></div><div class="ev"><p class="m">자료를 불러오는 중입니다.</p></div>';
  app.replaceChildren(box); root = $('.ev', box); $('#eq').value = query;
  if (D.loaded) draw(); else nav();
  if (Date.now() - D.loaded > 60000) { await load(); draw(); }
}
const back = async () => { if (usable && document.visibilityState === 'visible' && root?.isConnected && Date.now() - D.loaded > 300000) { try { await load(); draw(); } catch { /* 다음에 다시 */ } } };
document.addEventListener('visibilitychange', back);

// ---------- 조작 ----------
const setDone = (id, done) => save(() => api.patch('erp_alerts', eq('id', id), { status: done ? 'done' : 'open' }), done ? '' : '다시 급한 일에 올렸습니다.').then(() => {
  if (done && D.alerts.find((a) => a.id === id)?.status === 'done') toast('처리함으로 옮겼습니다.', () => setDone(id, false));
});
document.addEventListener('click', (e) => {
  const s = $('#sheet'); if (e.target === s) return s.close();
  const b = e.target.closest('button,a'); if (!b || !b.closest('.erp,#side,#dock,#sheet')) return undefined;
  const d = b.dataset;
  if (b.tagName === 'A') { if (s.open) s.close(); if (b.getAttribute('href') === location.hash && query) { query = ''; $('#eq').value = ''; draw(); } return undefined; }
  if ('pv' in d) { preview = d.pv; const to = '#e/' + (d.pv ? 'home' : 'admin-role'); if (location.hash === to) draw(); else location.hash = to; } else if (d.p) detail(d.p);
  else if (d.done) setDone(d.done, true);
  else if (d.go) { const c = document.getElementById('c-' + d.go); if (c) { document.querySelectorAll('.hit').forEach((x) => x.classList.remove('hit')); c.classList.add('hit'); c.scrollIntoView({ block: 'center' }); } } else if ('all' in d) { sheetAll(); s.showModal(); } else if ('close' in d) s.close();
  else if (d.mode) { try { localStorage.setItem('suseong-mode', d.mode); } catch { /* 저장 불가 */ } applyMode(); nav(); } else if (d.tabGo) { if (s.open) s.close(); $(`#tabs [data-tab=${d.tabGo}]`).click(); scrollTo(0, 0); }
  else if (d.ok) save(() => api.patch('profiles', eq('id', d.ok), { role: 'staff' }), '직원으로 승인했습니다. 역할을 고르세요.');
  else if (d.stop) save(() => api.patch('profiles', eq('id', d.stop), { role: 'pending' }), '사용을 중지했습니다. 승인 대기로 옮겼습니다.');
  else if (d.rdel) save(() => api.del('erp_roles', eq('id', d.rdel)), '역할을 지웠습니다.');
  return undefined;
});
document.addEventListener('change', (e) => {
  const t = e.target, d = t.dataset;
  if (d.perm) {
    const x = D.roles.find((r) => r.id === d.role), m = new Set(x.menus); let mon = x.money;
    if (d.perm === 'money') { mon = t.checked; if (!mon) m.delete('fin'); } else { if (t.checked) m.add(d.perm); else m.delete(d.perm); if (d.perm === 'fin' && t.checked) mon = true; }
    save(() => api.patch('erp_roles', eq('id', x.id), { menus: [...m], money: mon }), '저장했습니다.');
  } else if (d.staff) {
    const had = D.staff.some((s) => s.user_id === d.staff), q = eq('user_id', d.staff);
    save(() => (!t.value ? (had ? api.del('erp_staff', q) : null) : had ? api.patch('erp_staff', q, { role_id: t.value }) : api.post('erp_staff', { user_id: d.staff, role_id: t.value })), '역할을 바꿨습니다.');
  }
});
document.addEventListener('submit', (e) => {
  if (e.target.dataset?.form !== 'role') return; e.preventDefault();
  const n = $('#rn').value.trim(); if (!n) return;
  if (D.roles.some((x) => x.name === n)) { toast('같은 이름의 역할이 있습니다.'); return; }
  $('#rn').value = '';
  save(() => api.post('erp_roles', { id: 'r' + Date.now().toString(36), name: n, sort: Math.max(0, ...D.roles.map((x) => x.sort)) + 1 }), `'${n}' 역할을 만들었습니다.`);
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'eq') { query = e.target.value.trim(); draw(); }
  if (e.target.dataset?.ref) { refQ = e.target.value; $('#rl').innerHTML = refList(e.target.dataset.ref); }
});
let lw = innerWidth; addEventListener('resize', () => { if (innerWidth !== lw) { lw = innerWidth; if (usable) draw(); } });
