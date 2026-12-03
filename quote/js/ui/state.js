// The one store of the app: a plain state object that is replaced (never changed in place) on every update.
// Screens read it with useStore(selector) and change it only through ui/actions.js.
//
// Also kept here, because every screen module needs them at import time:
//  - the dialog registry: each screen module registers its own dialogs (registerDialog) and app.js renders
//    state.dialog through getDialog;
//  - the document checker: actions-output.js registers a function that measures the customer documents, and the
//    editor's actions call it after edits.
import { useLayoutEffect, useReducer, useRef } from '../vendor/ui.js';

/**
 * @typedef {object} AppState
 * @property {boolean} booting  true until boot() has decided where to start (nothing is shown meanwhile)
 * @property {'start'|'setup'|'main'} phase  start screen, first-run setup, or the work screens
 * @property {'folder'|'files'} mode  work folder connected, or single files opened and saved by hand
 * @property {FileSystemDirectoryHandle|null} dir  the work folder (also while it waits for permission)
 * @property {string} dirName  the folder's name for the screen
 * @property {'granted'|'prompt'|'denied'|null} permission  what the browser allows for `dir`
 * @property {string} userName  the name entered on this computer
 * @property {object|null} settings  normalised 설정.json; null in files mode and before the first setup
 * @property {{field: string, message: string}[]} settingsProblems  what the settings still lack (core/model.js)
 * @property {string|null} settingsError  Korean message when 설정.json exists but cannot be read; the file is then
 *   never written until the user asks for a new setup
 * @property {{fileName: string, summary: object, stamp: object}[]} list  the quotes of the work folder
 * @property {boolean} listLoading
 * @property {string} query  search text of the quote list
 * @property {object|null} open  the quote being edited: { session, fileName, quote, totals, checks, stamp, dirty,
 *   undo, redo, base, baseSavedAt } (see ui/actions.js)
 * @property {{key: string, id: string, fileName: string|null, project: string, customer: string, at: string,
 *   mode: string}[]} drafts  the work kept in this browser that was never saved (store/draft.js listDrafts)
 * @property {'header'|'items'|'cost'|'checks'|'output'} tab
 * @property {{groupId: string, rowId: string, field: string}|null} focus
 * @property {{id: number, name: string, props: object}|null} dialog  the open dialog (see showDialog)
 * @property {{id: string, kind: 'ok'|'warn'|'error', text: string}[]} toasts
 * @property {{rows: object[], extraHeaders: string[], issues: string[], losses: string[], loadedAt: string,
 *   error?: string}|null} catalog  품목단가표.xlsx as read (losses: what writing it would lose, see readCatalog)
 * @property {object|null} index  search index of the catalogue and the past quotes
 * @property {{w: number, h: number, rev: number}|null} seal  the seal picture kept on this computer (`rev` changes
 *   with every new picture)
 * @property {boolean} narrow  the window is at most 720 px wide (phone layout)
 * @property {boolean} includeSeal  whether the customer documents are drawn with the seal (set by the output screen)
 */

/**
 * The state before boot(): start screen, nothing connected, nothing open.
 * @returns {AppState}
 */
export function initialState() {
  return {
    booting: true,
    phase: 'start',
    mode: 'folder',
    dir: null,
    dirName: '',
    permission: null,
    userName: '',
    settings: null,
    settingsProblems: [],
    settingsError: null,
    list: [],
    listLoading: false,
    query: '',
    open: null,
    drafts: [],
    tab: 'header',
    focus: null,
    dialog: null,
    toasts: [],
    catalog: null,
    index: null,
    seal: null,
    narrow: false,
    includeSeal: false,
  };
}

let state = initialState();
const listeners = new Set();

/** The app store. */
export const store = {
  /**
   * The current state. Treat it as read-only: change it with set().
   * @returns {AppState}
   */
  get() {
    return state;
  },

  /**
   * Merges a patch into the state and tells the subscribers. A patch whose values are all the same as now
   * (Object.is) changes nothing and tells nobody.
   * @param {Partial<AppState>|((state: AppState) => Partial<AppState>|null|undefined)} patch  an object, or a
   *   function of the current state that returns one (null / undefined = no change)
   * @returns {void}
   */
  set(patch) {
    const next = typeof patch === 'function' ? patch(state) : patch;
    if (!next || typeof next !== 'object') return;
    const keys = Object.keys(next).filter((key) => key !== '__proto__');
    if (!keys.some((key) => !Object.is(state[key], next[key]))) return;
    const merged = { ...state };
    for (const key of keys) merged[key] = next[key];
    state = merged;
    for (const listener of [...listeners]) listener(state);
  },

  /**
   * Calls `fn(state)` after every change.
   * @param {(state: AppState) => void} fn
   * @returns {() => void} unsubscribes
   */
  subscribe(fn) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
};

/** Same value, or arrays / plain objects whose entries are the same values (one level deep). */
function shallowEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && Object.is(a[key], b[key]));
}

const everything = (s) => s;
const bump = (n) => n + 1;

/**
 * Reads a part of the state in a component and renders the component again when that part changes. The selected
 * value is compared shallowly: a selector may build a small object or array of state values
 * (`(s) => ({ phase: s.phase, mode: s.mode })`) without causing a render on every change of the store.
 * @template T
 * @param {(state: AppState) => T} [selector]  default: the whole state
 * @returns {T}
 */
export function useStore(selector = everything) {
  const [, redraw] = useReducer(bump, 0);
  const latest = useRef(selector);
  latest.current = selector;
  const selected = selector(state);
  const shown = useRef(selected);
  shown.current = selected;
  useLayoutEffect(() => {
    const check = () => {
      if (!shallowEqual(latest.current(state), shown.current)) redraw();
    };
    const unsubscribe = store.subscribe(check);
    check(); // a change between the render and the subscription
    return unsubscribe;
  }, []);
  return selected;
}

const dialogs = new Map();

/**
 * Makes a dialog component known under a name, so that showDialog(name, props) can open it. Screen modules call
 * this at import time.
 * @param {string} name
 * @param {(props: object) => any} Component  receives the props given to showDialog
 * @returns {void}
 */
export function registerDialog(name, Component) {
  dialogs.set(name, Component);
}

/**
 * The dialog component registered under a name.
 * @param {string} name
 * @returns {((props: object) => any)|undefined}
 */
export function getDialog(name) {
  return dialogs.get(name);
}

let docChecker = null;

/**
 * Registers the function that measures the customer documents of a quote (actions-output.js does this).
 * @param {((quote: object, totals: object) => {specMismatches: any, coverScale: number,
 *   pages: {cover: number, detail: number}})|null} fn  null removes it
 * @returns {void}
 */
export function setDocChecker(fn) {
  docChecker = typeof fn === 'function' ? fn : null;
}

/**
 * The registered document checker.
 * @returns {Function|null}
 */
export function getDocChecker() {
  return docChecker;
}
