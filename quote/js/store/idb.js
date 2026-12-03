// Small key-value store in the browser's IndexedDB: database 'ss-quote', one object store 'kv'.
// It holds what belongs to this computer only: the remembered work-folder handle ('folder'), unsaved drafts
// ('draft:<quote id>') and the seal picture ('seal').
// StoreError, the one error type every async function of the store folder rejects with, lives here because this
// module is the bottom of the folder's imports; folder.js re-exports it for the screens.

const DB_NAME = 'ss-quote';
const DB_VERSION = 1;
const STORE_NAME = 'kv';
const OPEN_TIMEOUT_MS = 10_000;
const LAST_CHAR = String.fromCharCode(0xffff); // sorts after every character a key can continue with
const MSG_UNAVAILABLE = '이 브라우저의 저장소를 쓰지 못했습니다. 사이트 데이터 저장이 막혀 있는지 확인하세요.';
const MSG_FULL = '이 브라우저의 저장 공간이 부족합니다.';

/**
 * What every async function of the store folder rejects with.
 * `code` says what happened; `message` is Korean and can be shown to the user as it is; `cause` is the browser's error.
 */
export class StoreError extends Error {
  /**
   * @param {'locked'|'gone'|'denied'|'quota'|'unknown'} code
   * @param {string} message  Korean text for the user
   * @param {{ cause?: unknown }} [options]
   */
  constructor(code, message, options) {
    super(message, options);
    this.name = 'StoreError';
    this.code = code;
  }
}

let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    const opening = new Promise((resolve, reject) => {
      const request = globalThis.indexedDB.open(DB_NAME, DB_VERSION);
      // Browsers have been seen to leave this request without any answer. The program must not wait forever.
      let waiting = true;
      const timer = setTimeout(() => {
        waiting = false;
        reject(new Error('IndexedDB did not answer'));
      }, OPEN_TIMEOUT_MS);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME);
      };
      request.onerror = () => {
        clearTimeout(timer);
        reject(request.error);
      };
      request.onsuccess = () => {
        clearTimeout(timer);
        const db = request.result;
        if (!waiting) {
          db.close(); // answered after the caller was already told it failed; the next call opens anew
          return;
        }
        const forget = () => {
          if (dbPromise === opening) dbPromise = null;
        };
        db.onversionchange = () => {
          db.close(); // a newer version of the program in another tab wants to upgrade the database
          forget();
        };
        db.onclose = forget; // the browser closed it (for example the user cleared the site data)
        resolve(db);
      };
    });
    opening.catch(() => {
      if (dbPromise === opening) dbPromise = null; // a failed open is tried again by the next call
    });
    dbPromise = opening;
  }
  return dbPromise;
}

function transact(mode, work) {
  const opening = openDb();
  return opening.then((db) => new Promise((resolve, reject) => {
    let tx;
    try {
      tx = db.transaction(STORE_NAME, mode);
    } catch (err) {
      if (dbPromise === opening) dbPromise = null; // the connection was closed under us
      reject(err);
      return;
    }
    const request = work(tx.objectStore(STORE_NAME));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || request.error || new Error('transaction aborted'));
  }));
}

async function run(mode, work) {
  try {
    try {
      return await transact(mode, work);
    } catch (err) {
      if (!err || err.name !== 'InvalidStateError') throw err;
      return await transact(mode, work); // closed connection: open again, once
    }
  } catch (err) {
    const full = Boolean(err) && err.name === 'QuotaExceededError';
    throw new StoreError(full ? 'quota' : 'unknown', full ? MSG_FULL : MSG_UNAVAILABLE, { cause: err });
  }
}

/**
 * Reads one value.
 * @param {string} key
 * @returns {Promise<any>} the stored value, or undefined when the key does not exist
 */
export async function idbGet(key) {
  return run('readonly', (store) => store.get(key));
}

/**
 * Stores a value under a key, replacing what was there.
 * @param {string} key
 * @param {any} value  anything the browser can clone: plain data, bytes, file-system handles
 * @returns {Promise<void>}
 */
export async function idbSet(key, value) {
  await run('readwrite', (store) => store.put(value, key));
}

/**
 * Removes a key. Removing a key that does not exist is not an error.
 * @param {string} key
 * @returns {Promise<void>}
 */
export async function idbDel(key) {
  await run('readwrite', (store) => store.delete(key));
}

/**
 * Lists the keys that start with a prefix.
 * @param {string} [prefix]  '' lists every key
 * @returns {Promise<string[]>} in ascending order
 */
export async function idbKeys(prefix = '') {
  const keys = await run('readonly', (store) => {
    const range = globalThis.IDBKeyRange.bound(prefix, prefix + LAST_CHAR);
    return store.getAllKeys(range);
  });
  return keys.filter((key) => typeof key === 'string' && key.startsWith(prefix));
}
