// 업무 앱 시작 페이지(apps/)와 자동화 설계 계산기(apps/calc/) 브라우저 시험
//   node tools/apps/e2e/calc.cjs          화면 사진은 tools/apps/out/
// 견적 프로그램 시험 도구(tools/quote/e2e/lib.cjs)를 그대로 써서 콘솔 오류·페이지 오류·보안 정책 위반·
// 다른 주소로 나가는 요청을 함께 감시합니다.
const fs = require('node:fs');
const path = require('node:path');
const { devices } = require('playwright');
const { launch, ROOT } = require('../../quote/e2e/lib.cjs');

const OUT = path.join(ROOT, 'tools', 'apps', 'out');
const IDS = ['cyl', 'servo', 'life', 'vac', 'conv', 'spd', 'ct', 'lift', 'beam', 'shock', 'air', 'bolt', 'robot'];

async function shot(page, name, fullPage = true) {
  fs.mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage });
}

/** PNG 머리(IHDR)에서 가로·세로를 읽는다. */
function pngSize(buf) {
  const sig = buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  return sig ? { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) } : null;
}

/** 지금 보이는 계산 결과를 읽는다. */
function readResult(page) {
  return page.evaluate(() => {
    const big = document.querySelector('#hero .big');
    const bars = [...document.querySelectorAll('#meters .mt')].map((mt) => {
      const i = mt.querySelector('.bar i');
      const inner = i.parentElement.clientWidth; // 막대 테두리 안쪽 폭
      return {
        c: mt.dataset.c,
        w: Number(i.dataset.w),
        styleW: i.style.width,
        ratio: inner ? i.getBoundingClientRect().width / inner : 0,
        color: getComputedStyle(i).backgroundColor,
      };
    });
    const flags = [...document.querySelectorAll('#sheet .flags li')].map((li) => ({
      c: li.dataset.c,
      dot: getComputedStyle(li, '::before').backgroundColor,
    }));
    return {
      hero: document.querySelector('#hero').innerText,
      big: big ? big.innerText : '',
      steps: document.querySelectorAll('#sheet ol li').length,
      text: document.querySelector('.work').innerText,
      bars,
      flags,
    };
  });
}

/** 색 이름(ok·warn·ng·dim)이 이 화면에서 실제로 어떤 색인지 */
function levelColors(page) {
  return page.evaluate(() => {
    const out = {};
    for (const k of ['ok', 'warn', 'ng', 'dim']) {
      const s = document.createElement('span');
      s.style.color = `var(--${k})`;
      document.body.appendChild(s);
      out[k] = getComputedStyle(s).color;
      s.remove();
    }
    return out;
  });
}

async function cspOf(page) {
  try {
    return await page.evaluate(() => window.__SS_CSP__ || []);
  } catch {
    return [];
  }
}

async function phoneContext(t, extra = {}) {
  const ctx = await t.browser.newContext({
    ...devices['Galaxy S9+'], viewport: { width: 360, height: 740 },
    locale: 'ko-KR', timezoneId: 'Asia/Seoul', ...extra,
  });
  await ctx.addInitScript(() => {
    window.__SS_CSP__ = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__SS_CSP__.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  return ctx;
}

(async () => {
  const t = await launch({ folderHook: false, viewport: { width: 1280, height: 900 } });
  const { page, check, equal, base, context } = t;
  const CALC = `${base}/apps/calc/`;

  // ---------- 시작 페이지 ----------
  await page.goto(`${base}/apps/`);
  equal('시작 페이지: 제목', await page.title(), '업무 앱 | 수성시스템스');
  equal('시작 페이지: 검색 제외', await page.getAttribute('meta[name=robots]', 'content'), 'noindex, nofollow');
  const links = await page.$$eval('.links a', (as) => as.map((a) => a.getAttribute('href')));
  equal('시작 페이지: 바로가기', links.join(' '), '/apps/calc/ /quote/');
  for (const href of links) equal(`시작 페이지: ${href} 열림`, (await page.request.get(base + href)).status(), 200);
  check('시작 페이지: 계산기 아이콘 표시', await page.$eval('.ico', (i) => i.complete && i.naturalWidth === 192));
  await shot(page, 'launcher-desk');

  // ---------- 계산기: 머리말·보안 ----------
  await page.goto(CALC);
  equal('계산기: 제목', await page.title(), '자동화 설계 계산기 | 수성시스템스');
  equal('계산기: 검색 제외', await page.getAttribute('meta[name=robots]', 'content'), 'noindex');
  const csp = await page.getAttribute('meta[http-equiv=Content-Security-Policy]', 'content');
  check('계산기: 보안 정책 default-src none', csp.includes("default-src 'none'") && csp.includes("script-src 'self'") && csp.includes("style-src 'self'"));
  check('계산기: 인라인 스크립트 없음', await page.$$eval('script:not([src])', (s) => s.length === 0));
  check('계산기: 설치 단추 자리는 비어 있음(설치 안내가 오기 전)', await page.$eval('#app', (a) => a.childElementCount === 0 && getComputedStyle(a).display === 'none'));

  // ---------- 글꼴 ----------
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready;
    return {
      loaded: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => `${f.family.replace(/"/g, '')} ${f.weight}`),
      body: getComputedStyle(document.body).fontFamily,
    };
  });
  check('글꼴: 본문 Pretendard', fonts.body.startsWith('Pretendard'), fonts.body);
  check('글꼴: Pretendard 내려받음', fonts.loaded.some((f) => f.startsWith('Pretendard')), fonts.loaded.join(', '));
  check('글꼴: Barlow Semi Condensed 내려받음', fonts.loaded.some((f) => f.startsWith('Barlow Semi Condensed')), fonts.loaded.join(', '));

  // ---------- 13개 항목 모두 계산 ----------
  const tabIds = await page.$$eval('#tabs button[data-id]', (bs) => bs.map((b) => b.dataset.id));
  equal('계산 항목 13개', tabIds.slice().sort().join(','), IDS.slice().sort().join(','));
  const colors = await levelColors(page);
  check('색: 적합·주의·부적합 색이 서로 다름', new Set([colors.ok, colors.warn, colors.ng]).size === 3, JSON.stringify(colors));
  let sawBar = 0;
  let sawFlag = 0;
  for (const id of IDS) {
    await page.click(`#tabs button[data-id=${id}]`);
    const r = await readResult(page);
    check(`${id}: 결과 숫자`, /\d/.test(r.big), r.big);
    check(`${id}: NaN·undefined 없음`, !/NaN|undefined|Infinity/.test(r.text));
    check(`${id}: 계산 근거`, r.steps > 0);
    for (const b of r.bars) {
      sawBar += 1;
      if (!check(`${id}: 막대 색 구분값`, ['ok', 'warn', 'ng'].includes(b.c), b.c)) break;
      check(`${id}: 막대 길이 = 사용률`, b.styleW.endsWith('%') && Math.abs(parseFloat(b.styleW) - b.w) < 0.001 && Math.abs(b.ratio - b.w / 100) < 0.02, JSON.stringify(b));
      check(`${id}: 막대 색 = ${b.c}`, b.color === colors[b.c], `${b.color} / ${colors[b.c]}`);
    }
    for (const f of r.flags) {
      sawFlag += 1;
      check(`${id}: 검토 메모 점 색 = ${f.c}`, f.dot === colors[f.c], `${f.dot} / ${colors[f.c]}`);
    }
  }
  check('여유 막대가 실제로 그려짐', sawBar >= 13, String(sawBar));
  check('검토 메모가 실제로 그려짐', sawFlag >= 1, String(sawFlag));

  // ---------- 계산서 복사·TXT 저장 ----------
  await page.click('#tabs button[data-id=cyl]');
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  await page.click('#copy');
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  check('복사: 계산서 본문', clip.startsWith('■ 공압 실린더 추력 계산서') && clip.includes('[계산 근거]'), clip.slice(0, 40));
  check('TXT 저장 단추 보임', await page.isVisible('#save'));
  const file = await t.download(() => page.click('#save'));
  check('TXT: 파일 이름', /^설계계산서_실린더_\d{8}-\d{4}\.txt$/.test(file.name), file.name);
  check('TXT: UTF-8 BOM(엑셀·메모장 한글)', file.bytes.subarray(0, 3).toString('hex') === 'efbbbf');
  const txt = file.bytes.subarray(3).toString('utf8');
  equal('TXT: 내용 = 복사 내용', txt.replace(/\(\d{4}[^)]*\)/, ''), clip.replace(/\(\d{4}[^)]*\)/, ''));
  check('TXT: 안내 문구', (await page.textContent('#msg')).includes('TXT 파일로 저장했습니다'));

  // ---------- 입력값 유지·예시값·되돌리기 ----------
  await page.fill('#f-cyl-D', '63');
  await page.reload();
  equal('입력값: 새로 열어도 유지', await page.inputValue('#f-cyl-D'), '63');
  await page.click('#reset');
  equal('예시값으로', await page.inputValue('#f-cyl-D'), '50');
  await page.click('#undo');
  equal('되돌리기', await page.inputValue('#f-cyl-D'), '63');
  await page.click('#reset');

  // ---------- 설치(manifest)·아이콘 ----------
  const manRes = await page.request.get(`${CALC}manifest.json`);
  const man = await manRes.json();
  equal('manifest: 이름', man.name, '자동화 설계 계산기');
  equal('manifest: 짧은 이름', man.short_name, '설계 계산기');
  check('manifest: 시작 주소·범위', man.start_url === '/apps/calc/' && man.scope === '/apps/calc/' && man.id === '/apps/calc/');
  equal('manifest: 창 모양', man.display, 'standalone');
  check('manifest: 192·512·maskable 아이콘', ['192x192', '512x512'].every((s) => man.icons.some((i) => i.sizes === s && !i.purpose))
    && man.icons.some((i) => i.purpose === 'maskable'));
  const iconList = [...man.icons.map((i) => ({ src: i.src, sizes: i.sizes })), { src: 'icons/apple-touch-icon.png', sizes: '180x180' }];
  for (const icon of iconList) {
    const res = await page.request.get(new URL(icon.src, CALC).href);
    const size = pngSize(await res.body());
    const [w, h] = icon.sizes.split('x').map(Number);
    check(`아이콘: ${icon.src} ${icon.sizes}`, res.status() === 200 && size && size.w === w && size.h === h, JSON.stringify(size));
  }
  const linked = await page.$$eval('link[rel=manifest],link[rel=apple-touch-icon],link[rel=icon]', (ls) => ls.map((l) => l.href));
  for (const href of linked) equal(`머리말 링크 열림: ${href.replace(base, '')}`, (await page.request.get(href)).status(), 200);

  // ---------- 오프라인 사본(sw.js) ----------
  const sw = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    const keys = await caches.keys();
    const cache = await caches.open('calc-v1');
    return { scope: reg.scope, keys, files: (await cache.keys()).length };
  });
  equal('sw: 범위', sw.scope, CALC);
  check('sw: 저장소 calc-v1', sw.keys.includes('calc-v1'), sw.keys.join(','));
  equal('sw: 미리 저장한 파일 수', sw.files >= 15, true);
  await page.reload();
  check('sw: 새로 열면 sw가 화면을 맡음', await page.evaluate(() => Boolean(navigator.serviceWorker.controller)));
  await context.setOffline(true);
  await page.reload();
  check('오프라인: 화면이 열림', (await page.title()) === '자동화 설계 계산기 | 수성시스템스' && /\d/.test(await page.textContent('#hero .big')));
  await page.click('#tabs button[data-id=beam]');
  check('오프라인: 다른 항목도 계산', /\d/.test(await page.textContent('#hero .big')));
  const offFonts = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, ''));
  });
  check('오프라인: 글꼴도 저장본으로', offFonts.includes('Pretendard') && offFonts.includes('Barlow Semi Condensed'), offFonts.join(', '));
  await context.setOffline(false);
  await page.goto(`${base}/quote/`);
  check('sw: 견적 프로그램은 건드리지 않음', await page.evaluate(() => navigator.serviceWorker.controller === null));
  await page.goto(CALC);

  // ---------- '앱으로 설치' 단추 (브라우저 설치 안내를 흉내 냄) ----------
  await page.evaluate(() => {
    const e = new Event('beforeinstallprompt', { cancelable: true });
    e.prompt = () => { window.__prompted = true; };
    e.userChoice = Promise.resolve({ outcome: 'accepted' });
    window.dispatchEvent(e);
  });
  equal('설치: 단추 나타남', (await page.textContent('#inst')).trim(), '앱으로 설치');
  await shot(page, 'calc-desk-light', false);
  await page.click('#inst');
  check('설치: 브라우저 설치 창 호출', await page.evaluate(() => window.__prompted === true));
  await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('설치했습니다'));
  check('설치: 단추 사라짐', (await page.$('#inst')) === null);

  // ---------- 어두운 화면 ----------
  await page.emulateMedia({ colorScheme: 'dark' });
  equal('어두운 화면: 바탕색', await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(27, 33, 40)');
  await page.click('#tabs button[data-id=lift]');
  await shot(page, 'calc-desk-dark-lift', false);
  await page.click('#tabs button[data-id=ct]');
  await shot(page, 'calc-desk-dark-ct', false);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.click('#tabs button[data-id=servo]');
  await shot(page, 'calc-desk-servo');

  // ---------- 휴대폰 (가로 360) ----------
  for (const scheme of ['light', 'dark']) {
    const ctx = await phoneContext(t, { colorScheme: scheme });
    const ph = t.watch(await ctx.newPage());
    await ph.goto(CALC);
    check(`휴대폰(${scheme}): 항목 고르기 상자`, (await ph.isVisible('#tabsel')) && !(await ph.isVisible('#tabs')));
    for (const id of IDS) {
      await ph.selectOption('#tabsel', id);
      const w = await ph.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, big: (document.querySelector('#hero .big') || {}).textContent || '' }));
      check(`휴대폰(${scheme}) ${id}: 가로 넘침 없음·결과`, w.sw <= w.iw && /\d/.test(w.big), JSON.stringify(w));
      if (scheme === 'light' && ['cyl', 'ct', 'lift'].includes(id)) await shot(ph, `calc-phone-${id}`);
    }
    if (scheme === 'dark') await shot(ph, 'calc-phone-dark-robot');
    await ph.goto(`${base}/apps/`);
    const lw = await ph.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
    check(`휴대폰(${scheme}) 시작 페이지: 가로 넘침 없음`, lw.sw <= lw.iw, JSON.stringify(lw));
    await shot(ph, `launcher-phone-${scheme}`);
    for (const v of await cspOf(ph)) t.problems.push(`CSP violation (phone): ${v}`);
    await ctx.close();
  }

  await t.finish();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
