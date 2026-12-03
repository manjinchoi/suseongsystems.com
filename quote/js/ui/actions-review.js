// Placeholder of the review actions (the review unit replaces this file).
import { toast } from './actions.js';

const MSG_NOT_READY = '준비 중입니다';

/**
 * Finalizes the open quote (placeholder: says that it is not ready yet).
 * @param {string} reason  why open warnings were let through
 * @returns {Promise<void>}
 */
export async function finalizeQuote(reason) { // eslint-disable-line no-unused-vars
  toast('warn', MSG_NOT_READY);
}

/**
 * Starts the next revision of a final quote (placeholder: says that it is not ready yet).
 * @returns {Promise<void>}
 */
export async function startRevisionAction() {
  toast('warn', MSG_NOT_READY);
}
