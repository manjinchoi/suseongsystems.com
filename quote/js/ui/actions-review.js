// Finalizing the open quote (확정) and starting its next revision (개정 시작), folder mode only. Both put the new
// version of the quote in the editor (core/revision.js) and save it at once; when the save fails the new version
// stays in the editor, unsaved, and a toast offers to save it again.
import { store } from './state.js';
import { checksNow, replaceOpenQuote, save, toast } from './actions.js';
import { commitPendingInput } from './widgets.js';
import { canEdit } from '../core/model.js';
import { canFinalize } from '../core/checks.js';
import { finalize, startRevision } from '../core/revision.js';

const MSG = Object.freeze({
  nothingOpen: '열려 있는 견적이 없습니다.',
  needsFolder: '작업 폴더를 연결해야 확정할 수 있습니다.',
  revisionNeedsFolder: '작업 폴더를 연결해야 개정을 시작할 수 있습니다.',
  noApprover: '설정에 확정자가 없습니다. 설정에서 확정자를 정하세요.',
  isFinal: '이미 확정된 견적입니다.',
  isImported: '가져온 견적은 확정할 수 없습니다. 복사해서 새 견적으로 만드세요.',
  reasonNeeded: '개정본은 변경 사유를 적어야 확정할 수 있습니다.',
  notFinal: '확정된 견적만 개정을 시작할 수 있습니다.',
  failed: '확정하지 못했습니다. 다시 시도하세요.',
  revisionFailed: '개정을 시작하지 못했습니다. 다시 시도하세요.',
  unsaved: '확정한 내용을 아직 저장하지 못했습니다. 다시 저장하세요.',
  resave: '다시 저장',
});

/**
 * Whether the user of this computer is the approver named in the settings (folder mode; files mode has no settings).
 * @param {{settings: object|null, userName: string}} state  the app state (or a part of it)
 * @returns {boolean}
 */
export function isApprover(state) {
  const approver = state?.settings?.approver;
  return typeof approver === 'string' && approver !== '' && state.userName === approver;
}

/**
 * Why the open quote cannot be finalized by this user now, in Korean; null when it can be (the checks aside:
 * see canFinalize).
 * @param {{open: object|null, mode: string, dir?: object|null, settings: object|null, userName: string}} state
 * @returns {string|null}
 */
export function finalizeRefusal(state) {
  if (!state?.open) return MSG.nothingOpen;
  if (state.mode !== 'folder') return MSG.needsFolder;
  const approver = state.settings?.approver;
  if (typeof approver !== 'string' || approver === '') return MSG.noApprover;
  if (state.userName !== approver) return `확정은 확정자(${approver})만 할 수 있습니다`;
  const status = state.open.quote?.meta?.status;
  if (status === 'imported') return MSG.isImported;
  if (!canEdit(state.open.quote)) return MSG.isFinal;
  return null;
}

/** 'R0으로', 'R1로': the particle follows how the last digit is read (영·삼·육 end in a consonant other than ㄹ). */
function asRevision(rev) {
  return `R${rev}${/[036]$/.test(String(rev)) ? '으로' : '로'}`;
}

/** The open quote is the given version, finalized and saved. */
function isSavedFinal(quote) {
  const { open } = store.get();
  return Boolean(open && open.quote.id === quote.id && open.quote.meta.status === 'final'
    && open.quote.meta.rev === quote.meta.rev && !open.dirty);
}

/** Saves the finalized quote; says so when it worked, else offers to save it again. */
async function saveFinal(quote) {
  await save();
  if (isSavedFinal(quote)) {
    toast('ok', `${asRevision(quote.meta.rev)} 확정했습니다`);
    return true;
  }
  const { open } = store.get();
  if (open && open.quote.id === quote.id && open.quote.meta.status === 'final' && open.dirty) {
    toast('error', MSG.unsaved, { action: { label: MSG.resave, onClick: () => { saveFinal(quote); } } });
  }
  return false;
}

/**
 * Finalizes the open quote (확정): approver and folder mode only, with every error and warning let through
 * (canFinalize). Records { rev, finalizedAt, finalizedBy, reason, total, snapshot }, makes the quote final and
 * saves it; toast 'R0으로 확정했습니다'. When the save fails the quote stays final in the editor and unsaved, and a
 * toast offers 다시 저장. Refusals are said in a toast.
 * @param {string} reason  변경 사유; required from R1 on, may be '' for R0
 * @returns {Promise<boolean>} true when the quote was finalized and saved
 */
export async function finalizeQuote(reason) {
  try {
    commitPendingInput();
    const s = store.get();
    const refusal = finalizeRefusal(s);
    if (refusal) {
      toast('warn', refusal);
      return false;
    }
    const { open } = s;
    const text = typeof reason === 'string' ? reason.trim() : '';
    if (open.quote.meta.rev >= 1 && text === '') {
      toast('warn', MSG.reasonNeeded);
      return false;
    }
    const gate = canFinalize(checksNow() ?? open.checks); // the checks as they are now, not as last shown
    if (!gate.ok) {
      toast('warn', `남은 오류·경고 ${gate.blockers.length}건을 점검 탭에서 처리한 뒤 확정하세요.`);
      return false;
    }
    const next = finalize(open.quote, open.totals, { by: s.userName, at: new Date().toISOString(), reason: text });
    replaceOpenQuote(next);
    if (store.get().open?.quote !== next) return false;
    return await saveFinal(next);
  } catch (err) {
    toast('error', err instanceof Error && err.message === 'not-editable' ? MSG.isFinal : MSG.failed);
    return false;
  }
}

/**
 * Starts the next revision of the open final quote (개정 시작): a draft R<n+1> with the same content, no
 * acknowledgements and the manual checks unticked; saved at once; toast '개정 R1 작성을 시작했습니다'. Folder mode only.
 * @returns {Promise<boolean>} true when the revision was started (also when its save then failed: it stays unsaved)
 */
export async function startRevisionAction() {
  try {
    commitPendingInput();
    const s = store.get();
    const { open } = s;
    if (!open) {
      toast('warn', MSG.nothingOpen);
      return false;
    }
    if (s.mode !== 'folder') {
      toast('warn', MSG.revisionNeedsFolder);
      return false;
    }
    const next = startRevision(open.quote, { by: s.userName, at: new Date().toISOString() });
    replaceOpenQuote(next);
    if (store.get().open?.quote !== next) return false;
    await save();
    const after = store.get().open;
    if (after && after.quote.id === next.id && after.quote.meta.rev === next.meta.rev) {
      toast('ok', `개정 R${next.meta.rev} 작성을 시작했습니다`);
    }
    return true;
  } catch (err) {
    toast('error', err instanceof Error && err.message === 'not-final' ? MSG.notFinal : MSG.revisionFailed);
    return false;
  }
}
