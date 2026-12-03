// Who may do what on this computer, read from the app state: whether its user is the approver named in the
// settings, and whether the customer documents made here are the official ones. Only the approver, on a PC with the
// work folder connected, makes official documents of a final quote (no draft mark, the seal allowed); a document
// made anywhere else carries the draft mark and never the seal (design §10). No imports: the store, the actions and
// the screens all use these.

/**
 * Whether the user of this computer is the approver named in the settings (folder mode; files mode has no settings).
 * @param {{settings?: object|null, userName?: string}|null} state  the app state (or a part of it)
 * @returns {boolean}
 */
export function isApprover(state) {
  const approver = state?.settings?.approver;
  return typeof approver === 'string' && approver !== '' && state.userName === approver;
}

/**
 * Whether the customer documents of a quote made on this computer are official: a final quote, with the work folder
 * connected, by the approver. Everything else is a draft (file name ending in _초안, "초 안" on the paper, no seal).
 * @param {{mode?: string, settings?: object|null, userName?: string}|null} state  the app state
 * @param {{meta?: {status?: string}}|null} quote
 * @returns {boolean}
 */
export function isOfficialOutput(state, quote) {
  return state?.mode === 'folder' && isApprover(state) && quote?.meta?.status === 'final';
}
