// 업무 메뉴(ERP) 브라우저 시험. 가짜 Supabase가 역할별로 자료를 걸러 주고, 화면이 그대로 따르는지 본다.
// 자료는 모두 지어낸 이름이다. 실제 DB의 행 수준 보안은 여기서 시험하지 않는다.
//   NODE_PATH=/opt/node22/lib/node_modules node tools/work/erp-e2e.cjs
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');
const { start } = require('../quote/serve.cjs');

const SB = 'https://rzdadxooyfstueaolgug.supabase.co';
const OUT = path.join(__dirname, 'out');
const kst = (n = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + n * 864e5));
const AMOUNT = 1234500000;
const seed = () => ({
  profiles: [['a', '관리자', 'admin'], ['b', '김경리', 'staff'], ['c', '이견적', 'staff'], ['d', '박설계', 'staff'], ['f', '정미정', 'staff'], ['g', '한대기', 'pending']].map(([id, name, role]) => ({ id, name, email: id + '@x.kr', role })),
  work_projects: [{ code: 'q1', name: '가상 반송라인', client: '가나산업', stage: 'quote', sort: 1, active: true }],
  work_reports: [],
  erp_roles: [['gyeongri', '경리', ['proj', 'buy', 'fin'], true], ['sales', '견적·영업', ['sales', 'proj', 'design', 'buy'], false], ['design', '설계', ['proj', 'design'], false], ['site', '제작·현장', ['proj', 'site'], false]].map(([id, name, menus, money], i) => ({ id, name, menus, money, sort: i + 1 })),
  erp_staff: [{ user_id: 'b', role_id: 'gyeongri' }, { user_id: 'c', role_id: 'sales' }, { user_id: 'd', role_id: 'design' }],
  erp_projects: [
    ['q1', '가상 반송라인', '가나산업', 'quote', 5], ['q2', '가상 <b>검사기</b>', '다라테크', 'submitted', -3], ['d1', '가상 조립셀 기구 설계', '마바오토', 'design', 2], ['w1', '가상 리프터 개조', '사아중공업', 'accept', 11], ['h1', '가상 보류건', '자차전자', 'hold', null],
  ].map(([id, name, client, stage, n]) => ({ id, name, client, end_customer: '', stage, health: '', next_due: n === null ? null : kst(n), deadline: null, deadline_label: '', last_activity: kst(-4), issue_count: 2, est: true, change: stage === 'design' })),
  erp_finance: ['q1', 'q2', 'd1', 'w1', 'h1'].map((project_id) => ({ project_id, amount: AMOUNT, amount_label: '견적', health_note: '', next_action: '결제 조건 확인', issues: ['잔금 시점'] })),
  erp_alerts: [
    ['s1', 'sales', 'sales-track', false, 'q2', '검사기 회신', 0], ['p1', 'proj', 'proj-order', false, 'd1', '조립셀 계약', 2], ['b1', 'buy', 'buy-po', false, 'd1', '서보 발주', 13], ['f1', 'fin', 'fin-bill', true, 'w1', '잔금 청구', -6],
  ].map(([id, menu, sub, money, project_id, name, n]) => ({ id, menu, sub, money, project_id, short: name, name, due: kst(n), due_label: '기한', todo: name + '을 처리', why: '시험용 설명', items: [], status: 'open' })),
  erp_intake: [{ id: 'i1', title: '가상 새 폴더', body: '등록 대기' }],
  erp_tools: [['t1', '견적 도구', 'sales', 'sales-quote', 'public'], ['t2', '트래커', 'sales', 'sales-rfq', 'claude'], ['t3', '작도 프로그램', 'design', 'design-lib', 'pc'], ['t4', '구매단가', 'buy', 'buy-price', 'app']].map(([id, name, menu, sub, kind], i) => ({ id, name, menu, sub, kind, url: ['pc', 'app'].includes(kind) ? null : 'https://example.com/' + id, note: '시험용', sort: i })),
  erp_meta: [{ id: 'sync', board_at: new Date().toISOString() }],
  prices: [...Array(75)].map((_, i) => ({ id: i, category: '모터', item: '모터 ' + i, maker: 'ABC', model: 'M' + i, spec: '200W', unit_price: 1000 + i, unit: 'EA', vendor: '가상상사', purchased_on: '2026-01-02', basis: '견적서' })),
  designers: [{ id: 1, name: '가상 설계자', form: '개인', field: '지그', tools: 'Inventor', career_years: 10, region: '대구', phone: '010-0000-0000', email: 'x@x.kr' }],
});
let db, log = [];
function visible(t, r, me) {
  if (me.role === 'admin') return true;
  const ro = db.erp_roles.find((x) => x.id === (db.erp_staff.find((s) => s.user_id === me.id) || {}).role_id), can = (m) => me.role === 'staff' && !!ro && ro.menus.includes(m), mon = me.role === 'staff' && !!ro && ro.money;
  const proj = (p) => (['won', 'design', 'build', 'install', 'accept', 'as', 'closed'].includes(p.stage) ? ['proj', 'design', 'buy', 'site', 'fin'].some(can) : can('sales'));
  return { profiles: () => r.id === me.id, work_projects: () => me.role === 'staff', work_reports: () => r.user_id === me.id, erp_roles: () => me.role === 'staff', erp_meta: () => me.role === 'staff', erp_staff: () => r.user_id === me.id, erp_projects: () => proj(r),
    erp_finance: () => mon && proj(db.erp_projects.find((p) => p.id === r.project_id)), erp_alerts: () => can(r.menu) && (!r.money || mon), erp_intake: () => can('sales'), erp_tools: () => can(r.menu), prices: () => can('buy'), designers: () => can('buy') }[t]();
}
async function handle(route) {
  const req = route.request(), u = new URL(req.url()), m = req.method(), body = req.postData() ? JSON.parse(req.postData()) : null;
  const json = (status, data) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
  if (u.pathname === '/auth/v1/token') { const id = body.email.split('@')[0]; return json(200, { access_token: 'tok.' + id, refresh_token: 'r', expires_in: 3600, user: { id, email: body.email } }); }
  if (u.pathname === '/auth/v1/logout') return json(204, null);
  const t = u.pathname.replace('/rest/v1/', ''), me = db.profiles.find((x) => 'Bearer tok.' + x.id === req.headers().authorization);
  if (!me || !db[t]) return json(401, { message: 'JWT' });
  const hit = db[t].filter((r) => visible(t, r, me) && [...u.searchParams].every(([k, v]) => !v.startsWith('eq.') || String(r[k]) === v.slice(3)));
  if (m === 'GET') { const text = JSON.stringify(hit); log.push([me.id, t, text]); return json(200, hit); }
  if (me.role !== 'admin' && !(m === 'PATCH' && t === 'erp_alerts')) return json(403, { message: 'row-level security', code: '42501' });
  if (m === 'POST') { const r = { menus: [], money: false, ...body }; db[t].push(r); return json(201, [r]); }
  if (m === 'PATCH') { hit.forEach((r) => Object.assign(r, body)); return json(200, hit); }
  db[t] = db[t].filter((r) => !hit.includes(r)); return json(200, hit);
}

const results = [], problems = [];
const check = (n, ok) => results.push([n, !!ok]);
async function open(browser, base, who, w = 1440, h = 900, dark = false, scale = 1) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: dark ? 'dark' : 'light', deviceScaleFactor: scale, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  await ctx.route(SB + '/**', handle);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(who + ' page error: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') problems.push(who + ' console: ' + m.text()); });
  await p.goto(base + '/work/'); await p.fill('#em', who + '@x.kr'); await p.fill('#pw', 'xxxxxx');
  await p.getByRole('button', { name: '로그인' }).click(); await p.locator('#btn-logout').waitFor();
  return p;
}
const go = async (p, id) => { await p.evaluate((x) => { location.hash = '#e/' + x; }, id); await p.waitForFunction(() => document.querySelector('.ev h1')); await p.waitForTimeout(60); };
const text = (p) => p.locator('#app').innerText();
const wide = (p) => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);

(async () => {
  fs.mkdirSync(OUT, { recursive: true }); db = seed();
  const srv = await start(0), browser = await chromium.launch();
  try {
    const a = await open(browser, srv.url, 'a', 1440, 900, false, 2);
    await a.getByRole('heading', { name: /3일 안에 끝낼 일 2건, 기한 지난 일 1건/ }).waitFor();
    check('관리자는 긴급 현황부터 열림', true);
    check('관리자는 일보 탭이 위에 없음', !(await a.locator('#tabs').isVisible()));
    check('관리자 메뉴 8개', await a.locator('#side .en-nav > a').count() === 8);
    await a.screenshot({ path: path.join(OUT, 'erp-pc.png') });
    const ids = await a.evaluate(async () => { const { MENU } = await import('/work/menu.js'); return MENU.flatMap((m) => [m.id, ...m.subs.map((s) => s.id)]); });
    for (const id of [...ids, 'stage-design', '없는메뉴']) { await go(a, id); if (await wide(a) > 0) problems.push('가로 넘침 PC ' + id); }
    check(`화면 ${ids.length + 2}개 열림 (PC)`, true);
    await go(a, 'sales-track'); check('이름의 꺾쇠를 글자로 표시', (await text(a)).includes('가상 <b>검사기</b>'));
    await a.locator('[data-p=q2]').first().click(); check('관리자 상세에 금액', (await a.locator('#sheet').innerText()).includes('12.35억')); await a.keyboard.press('Escape');
    await a.fill('#eq', '마바'); check('검색', (await text(a)).includes("'마바' 검색 1건"));
    await go(a, 'home'); await a.locator('#c-s1 [data-done]').click(); await a.getByText('처리함으로 옮겼습니다.').waitFor();
    check('처리함 저장', db.erp_alerts[0].status === 'done' && await a.locator('#c-s1').count() === 0);
    await a.getByRole('button', { name: '되돌리기' }).click(); await a.locator('#c-s1').waitFor(); check('처리함 되돌리기', db.erp_alerts[0].status === 'open');
    await go(a, 'buy-price'); await a.getByText('75건 중 60건 표시').waitFor(); await a.fill('#rq', 'M74'); check('구매단가 찾기', (await text(a)).includes('1,074원/EA'));
    await go(a, 'home-tools'); const tt = await text(a); check('업무 도구 구분 표시', ['이 앱 안에서 사용 1개', 'Claude 계정으로 여는 도구 1개', '로그인 없이 열리는 화면 1개', '회사 PC에서 실행하는 프로그램 1개'].every((x) => tt.includes(x)));

    // 권한 관리
    await go(a, 'admin-role'); await a.screenshot({ path: path.join(OUT, 'erp-roles.png'), fullPage: true });
    await a.locator('[data-ok=g]').click(); await a.locator('[data-staff=g]').waitFor(); check('승인', db.profiles.find((p) => p.id === 'g').role === 'staff');
    await a.locator('[data-staff=g]').selectOption('site'); await a.getByText('역할을 바꿨습니다.').waitFor(); check('역할 지정', db.erp_staff.some((s) => s.user_id === 'g' && s.role_id === 'site'));
    await a.locator('[data-role=design][data-perm=fin]').check(); await a.waitForTimeout(150); check('정산을 켜면 금액도 켜짐', db.erp_roles[2].money === true);
    await a.locator('[data-role=design][data-perm=money]').uncheck(); await a.waitForTimeout(150); check('금액을 끄면 정산도 꺼짐', !db.erp_roles[2].menus.includes('fin'));
    await a.fill('#rn', '시운전'); await a.getByRole('button', { name: '역할 추가' }).click(); await a.getByRole('heading', { name: '시운전' }).waitFor(); check('역할 추가', db.erp_roles.length === 5);
    await a.locator('[data-rdel]').click(); await a.waitForTimeout(150); check('역할 삭제', db.erp_roles.length === 4);
    await a.locator('[data-pv=design]').click(); await a.getByText("'설계' 역할로 미리 보는 중").waitFor(); check('미리 보기에 금액 없음', !(await text(a)).includes('억') && await a.locator('#side .en-nav > a').count() === 3);
    await a.locator('[data-pv=""]').click(); await a.getByRole('heading', { name: '권한 관리' }).waitFor();
    await a.locator('#side [data-mode=dark]').click(); check('다크 고정', await a.evaluate(() => getComputedStyle(document.body).backgroundColor) === 'rgb(15, 20, 25)');
    await a.locator('#side').getByRole('button', { name: '업무 일보' }).click(); await a.getByRole('heading', { name: '직원 일보 확인' }).waitFor(); check('업무 메뉴에서 일보로 이동', !(await a.url()).includes('#'));
    check('왼쪽 업무 일보 아래 3개', (await a.locator('#side .en-nav ul button').allInnerTexts()).join() === '직원 일보 확인,일보 쓰기,내가 쓴 일보');
    await a.screenshot({ path: path.join(OUT, 'erp-daily-pc.png') });
    await a.locator('#side [data-tab-go=mine]').click(); await a.getByRole('heading', { name: '내가 쓴 일보' }).waitFor();
    await a.locator('#side [data-tab-go=today]').click(); await a.getByText('오늘 한 일 적기').waitFor(); check('현재 화면 표시', await a.locator('#side [aria-current]').innerText() === '일보 쓰기');
    await a.locator('#side a').first().click(); await a.locator('.ev h1').waitFor(); check('일보에서 업무 메뉴로 이동', true);

    // 같은 브라우저에서 사람을 바꿔도 앞사람 자료가 남지 않음
    await a.locator('#btn-logout').click(); await a.locator('#em').waitFor(); check('로그아웃하면 메뉴 사라짐', !(await a.locator('#side').isVisible()));
    log = []; await a.fill('#em', 'd@x.kr'); await a.fill('#pw', 'xxxxxx'); await a.getByRole('button', { name: '로그인' }).click(); await a.getByText('오늘 한 일 적기').waitFor();
    check('직원은 일보부터 열리고 탭이 위에 있음', (await a.locator('#tabs button:visible').allInnerTexts()).join() === '일보 쓰기,내가 쓴 일보' && await a.locator('#side [data-tab-go]').count() === 0); await go(a, 'home'); check('앞사람 금액이 남지 않음', !(await text(a)).includes('억'));
    for (const id of ids) { await go(a, id); const x = await text(a); if (/12\.35억|1234500000|잔금 청구/.test(x)) problems.push('설계 역할에 금액 노출 ' + id); }
    check('설계 역할이 받은 자료에 금액 없음', !log.some(([, , x]) => x.includes(String(AMOUNT)))); await go(a, 'fin'); check('설계 역할에 정산 막힘', (await text(a)).includes('볼 수 없는 메뉴입니다'));

    // 폰
    for (const [who, menus] of [['b', 4], ['c', 5], ['f', 0]]) {
      const p = await open(browser, srv.url, who, 390, 844, who === 'b', 2); await p.getByText('오늘 한 일 적기').waitFor(); await p.waitForTimeout(100);
      check(who + ' 업무 메뉴 수 ' + menus, await p.locator('#dock').isVisible() === (menus > 0));
      if (!menus) { await p.evaluate(() => { location.hash = '#e/fin'; }); await p.waitForTimeout(150); check('역할 없는 직원은 일보만', (await text(p)).includes('오늘 한 일 적기')); continue; }
      for (const id of ids) { await go(p, id); if (await wide(p) > 0) problems.push('가로 넘침 폰 ' + id); }
      await go(p, 'home'); await p.waitForTimeout(200); await p.screenshot({ path: path.join(OUT, `erp-phone-${who}.png`) });
      await p.locator('#dock [data-all]').click(); check(who + ' 전체 메뉴', await p.locator('#sheet .en-nav > a').count() === menus); await p.screenshot({ path: path.join(OUT, `erp-all-${who}.png`) }); await p.keyboard.press('Escape');
      if (who === 'b') { await go(p, 'fin-bill'); check('경리는 금액 열람', (await text(p)).includes('12.35억') && (await text(p)).includes('잔금 청구')); await p.screenshot({ path: path.join(OUT, 'erp-fin.png') }); }
      await p.locator('#tabs [data-tab=today]').click(); await p.getByText('오늘 한 일 적기').waitFor(); await p.screenshot({ path: path.join(OUT, `erp-daily-${who}.png`) });
    }
    { // 관리자 폰: 전체 메뉴에서 일보로 가고, 일보 화면에서만 탭이 보임
      const p = await open(browser, srv.url, 'a', 390, 844, false, 2); await p.locator('.ev h1').waitFor(); const before = await p.locator('#tabs').isVisible();
      await p.locator('#dock [data-all]').click(); await p.locator('#sheet [data-tab-go=admin]').first().click(); await p.getByRole('heading', { name: '직원 일보 확인' }).waitFor();
      check('관리자 폰에서 일보 열기', !before && await p.locator('#tabs').isVisible() && !(await p.locator('#sheet').isVisible()) && await wide(p) <= 0); await p.screenshot({ path: path.join(OUT, 'erp-daily-a.png') });
      const f = (q, s) => q.locator(s).first().evaluate((e) => getComputedStyle(e).fontSize);
      await a.locator('#btn-logout').click(); await a.fill('#em', 'a@x.kr'); await a.fill('#pw', 'xxxxxx'); await a.getByRole('button', { name: '로그인' }).click(); await a.locator('.ev h1').waitFor();
      const small = await a.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.childNodes.length && [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) && parseFloat(getComputedStyle(e).fontSize) < 11).length);
      check('PC 제목 19px·11px 미만 글자 없음', await f(a, '.ev h1') === '19px' && small === 0);
      await go(p, 'home'); check('폰 제목은 그대로 24px', await f(p, '.ev h1') === '24px');
    }
    for (const w of [360, 700, 900]) { const p = await open(browser, srv.url, 'a', w); await p.locator('.ev h1').waitFor(); for (const id of ids) { await go(p, id); if (await wide(p) > 0) problems.push(`가로 넘침 ${w} ${id}`); } }
    check('폭 360·700·900 전 화면', true);
  } catch (e) { problems.push('test error: ' + e.message.split('\n').slice(0, 4).join(' | ')); } finally { await browser.close(); if (srv.close) srv.close(); }
  for (const [n, ok] of results) console.log((ok ? 'PASS ' : 'FAIL ') + n);
  for (const p of problems) console.log('PROBLEM ' + p);
  const bad = results.filter((r) => !r[1]).length + problems.length;
  console.log(bad ? `${bad} failed` : `all ${results.length} passed`);
  process.exit(bad ? 1 : 0);
})();
