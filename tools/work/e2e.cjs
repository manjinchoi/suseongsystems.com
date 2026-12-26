// 업무 일보 앱(/work/) 브라우저 시험. Supabase는 흉내 낸 가짜 서버로 바꿔 끼운다(실제 DB에 쓰지 않음).
//   NODE_PATH=/opt/node22/lib/node_modules node tools/work/e2e.cjs
// 흐름: 가입 → 승인 대기 → 관리자 승인 → 직원 일보 저장·고치기 → 관리자 전체 현황(제출·미제출·문제)
const path = require('node:path');
const fs = require('node:fs');
const { chromium, devices } = require('playwright');
const { start } = require('../quote/serve.cjs');

const SB = 'https://rzdadxooyfstueaolgug.supabase.co';
const OUT = path.join(__dirname, 'out');
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

// ---- 가짜 Supabase ----
const db = {
  users: {},   // email -> {id,password}
  profiles: [{ id: 'u-admin', email: 'boss@x.kr', name: '최전무', role: 'admin', created_at: '2026-12-01' }],
  work_projects: [
    { code: 'sample-cart', name: '가상 대차 3대', client: '가나산업', stage: 'design', sort: 10, active: true },
    { code: 'sample-line', name: '가상 라인', client: '다라테크', stage: 'quote', sort: 20, active: true },
    { code: '_office', name: '사내 업무', client: '수성시스템스', stage: 'internal', sort: 9000, active: true },
  ],
  work_reports: [],
};
db.users['boss@x.kr'] = { id: 'u-admin', password: 'boss123' };
let seq = 1;
const tok = (id) => 'tok.' + id;
const uidOf = (req) => (req.headers()['authorization'] || '').replace('Bearer tok.', '');
function filt(rows, q) {
  for (const [k, v] of q) {
    if (['select', 'order'].includes(k)) continue;
    const [op, val] = [v.slice(0, v.indexOf('.')), v.slice(v.indexOf('.') + 1)];
    rows = rows.filter((r) => op === 'eq' ? String(r[k]) === val : op === 'gte' ? String(r[k]) >= val : true);
  }
  return rows;
}
async function handle(route) {
  const req = route.request(); const u = new URL(req.url()); const p = u.pathname; const body = req.postData() ? JSON.parse(req.postData()) : null;
  const json = (status, data) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
  if (p === '/auth/v1/signup') {
    const id = 'u-' + (seq++); db.users[body.email] = { id, password: body.password };
    db.profiles.push({ id, email: body.email, name: body.data.name, role: 'pending', created_at: today });
    return json(200, { access_token: tok(id), refresh_token: 'r', expires_in: 3600, user: { id, email: body.email } });
  }
  if (p === '/auth/v1/token') {
    const us = db.users[body.email];
    if (!us || us.password !== body.password) return json(400, { error_description: 'Invalid login credentials' });
    return json(200, { access_token: tok(us.id), refresh_token: 'r', expires_in: 3600, user: { id: us.id, email: body.email } });
  }
  if (p === '/auth/v1/logout') return json(204, null);
  const t = p.replace('/rest/v1/', ''); const uid = uidOf(req); const me = db.profiles.find((x) => x.id === uid);
  const admin = me && me.role === 'admin';
  if (!me) return json(401, { message: 'JWT' });
  if (!db[t]) return json(404, { message: 'no table' });   // ERP 표가 없는 DB에서도 일보는 그대로 돌아야 한다
  if (req.method() === 'GET') {
    let rows = filt(db[t], u.searchParams);
    if (t === 'profiles' && !admin) rows = rows.filter((r) => r.id === uid);
    if (t === 'work_reports' && !admin) rows = rows.filter((r) => r.user_id === uid);
    if (t === 'work_projects' && me.role === 'pending') rows = [];
    return json(200, rows);
  }
  if (req.method() === 'POST' && t === 'work_reports') {
    if (me.role === 'pending') return json(403, { message: 'new row violates row-level security policy', code: '42501' });
    const r = { id: seq++, user_id: uid, created_at: new Date().toISOString(), ...body }; db.work_reports.push(r); return json(201, [r]);
  }
  if (req.method() === 'PATCH') {
    let rows = filt(db[t], u.searchParams);
    if (t === 'profiles' && !admin) rows = [];
    if (t === 'work_reports' && !admin) rows = rows.filter((r) => r.user_id === uid);
    rows.forEach((r) => Object.assign(r, body)); return json(200, rows);
  }
  if (req.method() === 'DELETE') {
    const rows = filt(db[t], u.searchParams).filter((r) => admin || r.user_id === uid);
    db[t] = db[t].filter((r) => !rows.includes(r)); return json(200, rows);
  }
  return json(404, { message: 'no' });
}

const results = []; const problems = []; const pages = [];
const check = (name, ok) => results.push([name, !!ok]);
async function ctxPage(browser, base, opts) {
  const ctx = await browser.newContext({ locale: 'ko-KR', timezoneId: 'Asia/Seoul', ...opts });
  await ctx.route(SB + '/**', handle);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push('page error: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push('console: ' + m.text()); });
  await ctx.addInitScript(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)); });
  pages.push(page);
  page.on('response', (r) => { if (r.status() >= 400 && !/\/rest\/v1\/erp_/.test(r.url())) problems.push('HTTP ' + r.status() + ' ' + r.url()); });
  await page.goto(base + '/work/');
  return page;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = await start(0);
  const browser = await chromium.launch();
  try {
    // 1) 직원: 폰에서 가입 → 승인 대기
    const phone = await ctxPage(browser, srv.url, devices['iPhone 13']);
    await phone.getByRole('button', { name: '가입 신청' }).click();
    await phone.fill('#nm', '김설계'); await phone.fill('#em', 'kim@x.kr'); await phone.fill('#pw', 'kim123');
    await phone.getByRole('button', { name: '가입 신청' }).click();
    await phone.getByText('승인 대기 중').waitFor();
    check('가입 후 승인 대기 화면', true);
    check('승인 전에는 메뉴가 안 보임', !(await phone.locator('#tabs').isVisible()));

    // 2) 관리자: PC에서 로그인 → 승인
    const pc = await ctxPage(browser, srv.url, { viewport: { width: 1280, height: 860 } });
    await pc.fill('#em', 'boss@x.kr'); await pc.fill('#pw', 'boss123');
    await pc.getByRole('button', { name: '로그인' }).click();
    await pc.getByRole('button', { name: '직원 일보 확인' }).click();
    await pc.getByText('가입 승인 대기').waitFor();
    await pc.getByRole('button', { name: '직원으로 승인' }).click();
    await pc.getByText('김설계 승인').waitFor();
    check('ERP 표가 없으면 업무 메뉴를 숨김', !(await pc.locator('#side').isVisible()));
    check('관리자가 직원 승인', db.profiles.find((x) => x.email === 'kim@x.kr').role === 'staff');

    // 3) 직원: 일보 쓰기
    await phone.getByRole('button', { name: '승인됐는지 다시 확인' }).click();
    await phone.getByText('오늘 한 일 적기').waitFor();
    await phone.selectOption('#pj', 'sample-cart');
    await phone.getByRole('button', { name: '설계', exact: true }).click();
    await phone.getByRole('button', { name: '30분 줄이기' }).click();        // 8 → 7.5h
    await phone.fill('#sm', '프레임 MA3-01 제작도 12매');
    await phone.fill('#is', '시트부 +200 기준 확인 필요');
    await phone.check('#ur');
    await phone.fill('#tm', '승인도 송부');
    await phone.screenshot({ path: path.join(OUT, 'phone-form.png'), fullPage: true });
    await phone.getByRole('button', { name: '일보 저장' }).click();
    await phone.getByText('저장했습니다').waitFor();
    const r = db.work_reports[0];
    check('일보 저장 값', r && r.hours === 7.5 && r.kind === '설계' && r.project_code === 'sample-cart' && r.urgent === true && r.work_date === today);
    check('오늘 합계 표시', await phone.getByText('7.5h').first().isVisible());
    // 빈 칸으로 저장하면 막힘
    await phone.getByRole('button', { name: '일보 저장' }).click();
    await phone.getByText('프로젝트를 골라 주세요').waitFor();
    check('필수 칸 검사', db.work_reports.length === 1);
    // 고치기
    await phone.getByRole('button', { name: '고치기' }).click();
    await phone.getByRole('button', { name: '30분 늘리기' }).click();
    await phone.getByRole('button', { name: '고친 내용 저장' }).click();
    await phone.getByText('저장했습니다').waitFor();
    check('고치기 반영(8h)', db.work_reports[0].hours === 8);
    await phone.screenshot({ path: path.join(OUT, 'phone-list.png'), fullPage: true });

    // 4) 관리자: 전체 현황
    await pc.getByRole('button', { name: '일보 쓰기' }).click();
    await pc.getByRole('button', { name: '직원 일보 확인' }).click();
    await pc.getByRole('heading', { name: '직원 일보 확인' }).waitFor();   // '문제·요청'은 오늘 일보 입력 칸에도 있어 제목을 기다린다
    const txt = await pc.locator('main').innerText();
    check('관리자 화면: 제출 1/1', /1\/1/.test(txt));
    check('관리자 화면: 문제 표시', txt.includes('시트부 +200 기준 확인 필요') && txt.includes('급함'));
    check('관리자 화면: 관리자는 미제출 대상 아님', !txt.includes('미제출'));
    await pc.screenshot({ path: path.join(OUT, 'pc-admin.png'), fullPage: true });

    // 5) 내 기록
    await phone.getByRole('button', { name: '내가 쓴 일보' }).click();
    await phone.getByRole('heading', { name: /최근 14일/ }).waitFor();
    check('내 기록 M/D', (await phone.locator('main').innerText()).includes('1 M/D'));

    for (const pg of [phone, pc]) { const c = await pg.evaluate(() => window.__csp); if (c.length) problems.push('CSP: ' + c.join(', ')); }
    // 6) 설치 가능 조건: manifest·서비스 워커
    const sw = await pc.evaluate(async () => !!(await navigator.serviceWorker.getRegistration('/work/')));
    check('서비스 워커 등록', sw);
  } catch (e) {
    problems.push('test error: ' + e.message.split('\n').slice(0,4).join(' | '));
    for (const pg of pages) console.log('PAGE:', (await pg.locator('main').innerText().catch(() => '')).slice(0, 300));
  } finally {
    await browser.close(); srv.close && srv.close();
  }
  for (const [n, ok] of results) console.log((ok ? 'PASS ' : 'FAIL ') + n);
  for (const p of problems) console.log('PROBLEM ' + p);
  const bad = results.filter((r) => !r[1]).length + problems.length;
  console.log(bad ? `${bad} failed` : `all ${results.length} passed`);
  process.exit(bad ? 1 : 0);
})();
