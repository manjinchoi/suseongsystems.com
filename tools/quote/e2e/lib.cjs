// Shared helpers for the browser checks (Playwright). Every e2e/*.cjs script uses these so that all of them
// watch the same things: console errors, page errors, CSP violations and requests that leave the origin.
//
//   const { launch } = require('./lib.cjs');
//   (async () => {
//     const t = await launch();                       // desktop Chromium, work folder = browser-private storage (OPFS)
//     await t.page.goto(`${t.base}/quote/`);
//     t.check('title', (await t.page.title()).includes('견적'));
//     await t.finish();                               // prints the result, exits 1 on any failed check or problem
//   })();
const fs = require('node:fs');
const path = require('node:path');
const { chromium, devices } = require('playwright');
const { start, ROOT } = require('../serve.cjs');

const OUT_DIR = path.join(ROOT, 'tools', 'quote', 'out');

/**
 * @param {object} [opts]
 * @param {boolean} [opts.folderHook=true]  make "작업 폴더 연결" use OPFS instead of the native folder picker
 * @param {string|null} [opts.device=null]  Playwright device name (e.g. 'Pixel 7') for the phone layout
 * @param {object} [opts.viewport]          desktop viewport, default 1440 x 900
 */
async function launch(opts = {}) {
  const { folderHook = true, device = null, viewport = { width: 1440, height: 900 } } = opts;
  const server = await start(0);
  // A UTF-8 locale for the browser process: without one (a bare container) Chromium names every download with a
  // Korean file name "download", which no PC of the users does.
  const browser = await chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } });
  const context = await browser.newContext({
    acceptDownloads: true,
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
    ...(device ? devices[device] : { viewport }),
  });
  await context.addInitScript(() => {
    window.__SS_CSP__ = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__SS_CSP__.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  if (folderHook) {
    await context.addInitScript(() => {
      window.__SS_QUOTE_TEST__ = { pickDir: () => navigator.storage.getDirectory() };
    });
  }
  const problems = [];
  const results = [];

  function watch(page) {
    page.on('console', (msg) => {
      if (msg.type() === 'error') problems.push(`console error: ${msg.text()}`);
    });
    page.on('pageerror', (err) => problems.push(`page error: ${err.message}`));
    page.on('request', (req) => {
      const url = req.url();
      if (url.startsWith('data:') || url.startsWith('blob:')) return;
      if (!url.startsWith(`${server.url}/`)) problems.push(`request left the origin: ${url}`);
    });
    return page;
  }

  const page = watch(await context.newPage());

  function check(name, condition, detail = '') {
    const ok = Boolean(condition);
    results.push({ name, ok, detail });
    process.stdout.write(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? ` — ${detail}` : ''}\n`);
    return ok;
  }

  function equal(name, actual, expected) {
    return check(name, actual === expected, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }

  /** Runs fn and returns the file the page offers for download as { name, bytes }. */
  async function download(fn, targetPage = page) {
    const [dl] = await Promise.all([targetPage.waitForEvent('download'), fn()]);
    const file = await dl.path();
    return { name: dl.suggestedFilename(), bytes: fs.readFileSync(file) };
  }

  /** Writes a file into the OPFS work folder. parts = ['견적작업', 'a.json']; data = string or Buffer. */
  async function seedFile(parts, data, targetPage = page) {
    const b64 = Buffer.isBuffer(data) ? data.toString('base64') : Buffer.from(String(data), 'utf8').toString('base64');
    await targetPage.evaluate(async ({ parts: p, b64: encoded }) => {
      let dir = await navigator.storage.getDirectory();
      for (const name of p.slice(0, -1)) dir = await dir.getDirectoryHandle(name, { create: true });
      const handle = await dir.getFileHandle(p[p.length - 1], { create: true });
      const w = await handle.createWritable();
      const bin = atob(encoded);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      await w.write(bytes);
      await w.close();
    }, { parts, b64 });
  }

  /** Reads a file from the OPFS work folder as a Buffer, or null when it does not exist. */
  async function readFile(parts, targetPage = page) {
    const b64 = await targetPage.evaluate(async (p) => {
      try {
        let dir = await navigator.storage.getDirectory();
        for (const name of p.slice(0, -1)) dir = await dir.getDirectoryHandle(name);
        const file = await (await dir.getFileHandle(p[p.length - 1])).getFile();
        const bytes = new Uint8Array(await file.arrayBuffer());
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(bin);
      } catch {
        return null;
      }
    }, parts);
    return b64 === null ? null : Buffer.from(b64, 'base64');
  }

  /** Lists the names in an OPFS folder ([] when it does not exist). */
  async function listDir(parts = [], targetPage = page) {
    return targetPage.evaluate(async (p) => {
      try {
        let dir = await navigator.storage.getDirectory();
        for (const name of p) dir = await dir.getDirectoryHandle(name);
        const names = [];
        for await (const name of dir.keys()) names.push(name);
        return names.sort();
      } catch {
        return [];
      }
    }, parts);
  }

  async function screenshot(name, targetPage = page) {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const file = path.join(OUT_DIR, `${name}.png`);
    await targetPage.screenshot({ path: file, fullPage: true });
    return file;
  }

  async function finish(targetPage = page) {
    let csp = [];
    try {
      csp = await targetPage.evaluate(() => window.__SS_CSP__ || []);
    } catch {
      csp = [];
    }
    for (const v of csp) problems.push(`CSP violation: ${v}`);
    await browser.close();
    await server.close();
    const failed = results.filter((r) => !r.ok);
    for (const p of problems) process.stdout.write(`PROBLEM ${p}\n`);
    process.stdout.write(`${results.length - failed.length}/${results.length} checks passed, ${problems.length} problems\n`);
    process.exit(failed.length || problems.length ? 1 : 0);
  }

  return {
    server, browser, context, page, base: server.url, problems, results, outDir: OUT_DIR,
    watch, check, equal, download, seedFile, readFile, listDir, screenshot, finish,
  };
}

module.exports = { launch, OUT_DIR, ROOT };
