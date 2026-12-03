// Small things this browser remembers about its user: the name written into saved quotes and a few screen
// preferences. They live in localStorage; when the browser refuses it (private window, blocked site data, full
// storage) the values are kept in memory for as long as the page is open, so the program keeps working.

const PREFIX = 'ss-quote:';
const USER_KEY = 'user';
const PREF_PREFIX = 'pref:';

/** Values whose last write did not reach localStorage (null = removed). They win over what localStorage holds. */
const memory = new Map();

function read(key) {
  if (memory.has(key)) return memory.get(key);
  try {
    return globalThis.localStorage.getItem(PREFIX + key);
  } catch {
    return null;
  }
}

function write(key, text) {
  try {
    if (text === null) globalThis.localStorage.removeItem(PREFIX + key);
    else globalThis.localStorage.setItem(PREFIX + key, text);
    memory.delete(key);
  } catch {
    memory.set(key, text);
  }
}

/**
 * The user's name as entered on this computer.
 * @returns {string} '' when no name has been entered yet
 */
export function getUserName() {
  return read(USER_KEY) || '';
}

/**
 * Remembers the user's name (surrounding spaces are dropped).
 * @param {string} name
 * @returns {string} the name as it is kept
 */
export function setUserName(name) {
  const kept = String(name ?? '').trim();
  write(USER_KEY, kept);
  return kept;
}

/**
 * Reads a preference.
 * @param {string} key
 * @param {any} [fallback]  returned when the preference was never set or cannot be read
 * @returns {any}
 */
export function getPref(key, fallback = null) {
  const text = read(PREF_PREFIX + key);
  if (text === null) return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

/**
 * Remembers a preference. The value must be plain data (it is kept as JSON); undefined removes the preference.
 * @param {string} key
 * @param {any} value
 * @returns {void}
 */
export function setPref(key, value) {
  let text = null;
  try {
    const json = JSON.stringify(value);
    if (typeof json === 'string') text = json;
  } catch {
    text = null;
  }
  write(PREF_PREFIX + key, text);
}
