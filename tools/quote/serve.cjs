// Static file server for local checks: serves the repository root the way GitHub Pages does.
//   node tools/quote/serve.cjs [port]        then open http://localhost:4173/quote/
// Tests use it through start(): const { start } = require('../serve.cjs'); const srv = await start(0);
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

function resolvePath(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split('?')[0].split('#')[0]);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const target = path.resolve(ROOT, `.${decoded}`);
  if (target !== ROOT && !target.startsWith(ROOT + path.sep)) return null;
  return target;
}

function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    res.end();
    return;
  }
  let target = resolvePath(req.url || '/');
  if (!target) {
    res.writeHead(400);
    res.end('bad request');
    return;
  }
  fs.stat(target, (err, st) => {
    if (!err && st.isDirectory()) {
      if (!(req.url || '').split('?')[0].endsWith('/')) {
        res.writeHead(301, { Location: `${(req.url || '').split('?')[0]}/` });
        res.end();
        return;
      }
      target = path.join(target, 'index.html');
    }
    fs.readFile(target, (readErr, body) => {
      if (readErr) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': TYPES[path.extname(target).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store',
        'Content-Length': body.length,
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    });
  });
}

/** Starts the server. Port 0 picks a free port. Resolves to { port, url, close }. */
function start(port = 4173) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const actual = server.address().port;
      resolve({
        port: actual,
        url: `http://127.0.0.1:${actual}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

module.exports = { start, ROOT };

if (require.main === module) {
  const port = Number(process.argv[2] || 4173);
  start(port).then(
    (srv) => process.stdout.write(`serving ${ROOT} at ${srv.url}/quote/\n`),
    (err) => {
      process.stderr.write(`${err.message}\n`);
      process.exit(1);
    },
  );
}
