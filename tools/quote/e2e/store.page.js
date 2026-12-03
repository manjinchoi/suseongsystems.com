// Harness module of tools/quote/e2e/store.cjs (loaded by store.html). It puts the store modules on
// window.__store and a few helpers on window.__t so that the Playwright script can drive them with page.evaluate.
import * as idb from '../../../quote/js/store/idb.js';
import * as folder from '../../../quote/js/store/folder.js';
import * as files from '../../../quote/js/store/files.js';
import * as draft from '../../../quote/js/store/draft.js';
import * as seal from '../../../quote/js/store/seal.js';
import * as session from '../../../quote/js/store/session.js';

/** Runs fn and reports how it ended in a form that survives page.evaluate. */
async function caught(fn) {
  try {
    return { ok: true, value: await fn() };
  } catch (err) {
    return {
      ok: false,
      storeError: err instanceof folder.StoreError,
      name: err ? err.name : null,
      code: err ? err.code : null,
      message: err ? err.message : null,
      cause: err && err.cause ? err.cause.name : null,
    };
  }
}

/** While fn runs, target[method] rejects with a DOMException of the given name (a file locked by Excel, a full disk …). */
async function failing(target, method, errorName, fn) {
  const own = Object.getOwnPropertyDescriptor(target, method);
  target[method] = () => Promise.reject(new DOMException('simulated by the test', errorName));
  try {
    return await fn();
  } finally {
    if (own) Object.defineProperty(target, method, own);
    else delete target[method];
  }
}

/** Arms the button: the next real click runs fn. The outcome is read with `await window.__click`. */
function onClick(fn) {
  const button = document.getElementById('gesture');
  window.__click = new Promise((resolve) => {
    button.addEventListener('click', () => resolve(caught(fn)), { once: true });
  });
}

/** Draws a test picture (a red disc on a transparent ground) and returns its encoded bytes. */
async function picture({ w, h, type = 'image/png' }) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#c0261c';
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, Math.min(w, h) * 0.4, 0, Math.PI * 2);
  ctx.fill();
  const blob = await new Promise((resolve) => { canvas.toBlob(resolve, type); });
  return new Uint8Array(await blob.arrayBuffer());
}

/** Reads the signature and the pixel size out of PNG bytes. */
function pngInfo(bytes) {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { png: signature.every((b, i) => bytes[i] === b), w: view.getUint32(16), h: view.getUint32(20) };
}

/** Decodes picture bytes and returns [r, g, b, a] of one pixel. */
async function pixel(bytes, x, y) {
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0);
  return Array.from(ctx.getImageData(x, y, 1, 1).data);
}

/** Reads a file of the browser-private file system as text (null when it does not exist). */
async function readText(parts) {
  try {
    let dir = await navigator.storage.getDirectory();
    for (const name of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(name);
    return await (await (await dir.getFileHandle(parts[parts.length - 1])).getFile()).text();
  } catch {
    return null;
  }
}

window.__store = { idb, folder, files, draft, seal, session };
window.__t = { caught, failing, onClick, picture, pngInfo, pixel, readText };
