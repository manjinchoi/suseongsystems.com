// The company seal picture. It is kept only in this browser (never in the work folder, never in the repository)
// and goes into a document only when a finalized quote is exported on this computer.
import { StoreError, idbGet, idbSet, idbDel } from './idb.js';

const SEAL_KEY = 'seal';
const MAX_SIDE_PX = 600;
const MIME = 'image/png';
const MSG_NOT_A_PICTURE = '그림 파일을 읽지 못했습니다.';

/** Decodes any picture the browser understands and re-encodes it as a PNG whose longer side is at most 600 px. */
async function toPng(bytes, mime) {
  const bitmap = await createImageBitmap(new Blob([bytes], { type: mime || '' }));
  try {
    const scale = Math.min(1, MAX_SIDE_PX / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, w, h);
    const blob = await new Promise((resolve) => {
      canvas.toBlob(resolve, MIME);
    });
    if (!blob) throw new Error('the canvas could not be encoded');
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: MIME, w, h };
  } finally {
    bitmap.close();
  }
}

/**
 * Keeps a picture as the seal of this computer, replacing the one kept before.
 * The picture is re-encoded as PNG and scaled down so that its longer side is at most 600 px.
 * @param {{ bytes: Uint8Array, mime?: string }} picture  PNG, JPEG or another picture format the browser reads
 * @returns {Promise<{ w: number, h: number }>} the size of the kept picture in px.
 *   Rejects with StoreError 'unknown' (`그림 파일을 읽지 못했습니다.`) when the bytes are not a picture.
 */
export async function saveSeal({ bytes, mime } = {}) {
  let seal;
  try {
    if (!ArrayBuffer.isView(bytes) && !(bytes instanceof ArrayBuffer)) throw new TypeError('no picture bytes');
    seal = await toPng(bytes, mime);
  } catch (err) {
    throw new StoreError('unknown', MSG_NOT_A_PICTURE, { cause: err });
  }
  await idbSet(SEAL_KEY, seal);
  return { w: seal.w, h: seal.h };
}

/**
 * The seal kept in this browser.
 * @returns {Promise<{ bytes: Uint8Array, mime: 'image/png', w: number, h: number }|null>} null when none is kept
 */
export async function loadSeal() {
  const seal = await idbGet(SEAL_KEY);
  if (!seal || !(seal.bytes instanceof Uint8Array) || !(seal.w > 0) || !(seal.h > 0)) return null;
  return { bytes: seal.bytes, mime: MIME, w: seal.w, h: seal.h };
}

/**
 * Removes the seal from this browser.
 * @returns {Promise<void>}
 */
export async function clearSeal() {
  await idbDel(SEAL_KEY);
}
