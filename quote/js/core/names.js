// File names: the work file of a quote and the files that are handed to people.
//
// The names are built from texts somebody typed (customer, project), so every part is cleaned first. A name made
// here can be saved on a Windows share, on a Mac and from a download dialog without being changed or refused:
// no path characters, no control characters, no dot or space at the end, no reserved device name, composed
// Hangul (NFC) and a bounded length.

import { isoToYymmdd } from './num.js';
import { normaliseText } from './model.js';

const EMPTY_PART = '미정';
const DEFAULT_MAX_LEN = 40;
const CUSTOMER_MAX_LEN = 30;
const PROJECT_MAX_LEN = 40;
const NO_DATE = '000000';
const DRAFT_SUFFIX = '_초안';
const QUOTE_PREFIX = '견적서';
const INTERNAL_PREFIX = '[내부] 원가계산서';

// Characters a Windows file name cannot hold.
const FORBIDDEN = /[\\/:*?"<>|]/g;
// Marks nobody sees but which change how a name reads, sorts or compares: soft hyphen, zero-width space,
// word joiner, direction marks and overrides, the byte-order mark. The zero-width joiner (U+200D) stays,
// because emoji sequences are built with it.
const INVISIBLE = /[\u00AD\u061C\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const WHITESPACE = /\s+/g;
// C0 and C1 control characters. Tabs and line breaks have already become spaces when this is applied.
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/g;
// Half of a surrogate pair on its own (with the u flag a complete pair is one character and does not match).
const LONE_SURROGATE = /[\uD800-\uDFFF]/gu;
const TRAILING_DOTS_AND_SPACES = /[. ]+$/;
// A zero-width joiner at the end joins nothing (it is what a cut through an emoji sequence leaves behind).
const DANGLING_JOINER = /\u200D+$/;
// Device names of Windows, alone or followed by an extension ("NUL.txt" is still the device).
const RESERVED = /^(con|prn|aux|nul|com[0-9\u00B9\u00B2\u00B3]|lpt[0-9\u00B9\u00B2\u00B3])(?= *(?:\.|$))/i;
// A work file whose name starts with one of these is not shown in the quote list (hidden and lock files).
const HIDING_START = /^[.~\s]+/;

let segmenter;

/** The text as the pieces a reader sees as one character each (an emoji family, a flag, a letter with its mark). */
function graphemes(text) {
  if (segmenter === undefined) {
    segmenter = typeof Intl === 'object' && typeof Intl.Segmenter === 'function'
      ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
      : null;
  }
  return segmenter ? Array.from(segmenter.segment(text), (part) => part.segment) : Array.from(text);
}

/** The longest start of the text that has at most `limit` code points and does not end inside a character. */
function cutToLength(text, limit) {
  const points = Array.from(text);
  if (points.length <= limit) return text;
  let out = '';
  let used = 0;
  for (const piece of graphemes(text)) {
    const size = Array.from(piece).length;
    if (used + size > limit) break;
    out += piece;
    used += size;
  }
  // The very first character is itself longer than the limit (a long emoji sequence): keep its start.
  if (used === 0) out = points.slice(0, limit).join('');
  return out.replace(DANGLING_JOINER, '');
}

/** Plain values as text; anything else (objects, lists, symbols, nothing) is the empty text. */
function plainText(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

/**
 * One piece of a file name made from text somebody typed.
 * Removes \ / : * ? " < > | and control characters, turns every run of whitespace (line breaks and tabs too)
 * into one space, writes the text in composed form (NFC), cuts it to `maxLen` code points without splitting an
 * emoji or a letter from its mark, and strips dots and spaces at the end. An empty result becomes '미정'; a
 * Windows device name (CON, PRN, AUX, NUL, COM0-9, LPT0-9, with or without an extension) gets a '_' after it.
 * Never throws; the result of a second pass is the same as that of the first.
 * @param {*} text
 * @param {number} [maxLen]  positive whole number of code points; anything else means 40
 * @returns {string}
 */
export function safeFilePart(text, maxLen = DEFAULT_MAX_LEN) {
  const limit = Number.isInteger(maxLen) && maxLen > 0 ? maxLen : DEFAULT_MAX_LEN;
  const cleaned = plainText(text)
    .replace(LONE_SURROGATE, '')
    .replace(INVISIBLE, '')
    .replace(WHITESPACE, ' ')
    .replace(CONTROL, '')
    .replace(FORBIDDEN, '');
  const part = cutToLength(normaliseText(cleaned).replace(TRAILING_DOTS_AND_SPACES, ''), limit)
    .replace(TRAILING_DOTS_AND_SPACES, '');
  if (part === '') return EMPTY_PART;
  return part.replace(RESERVED, '$1_');
}

/**
 * The name of a quote's work file: '<거래처>_<공사명>.json' (customer cut to 30 code points, project to 40),
 * for example '테스트산업(주)_조립라인 컨베이어 이설 공사.json'. The name never starts with a dot or a tilde,
 * because the quote list leaves such files out.
 * @param {object} quote
 * @returns {string}
 */
export function workFileName(quote) {
  const customer = safeFilePart(quote?.header?.customer, CUSTOMER_MAX_LEN).replace(HIDING_START, '') || EMPTY_PART;
  const project = safeFilePart(quote?.header?.project, PROJECT_MAX_LEN);
  return `${customer}_${project}.json`;
}

/**
 * The file name, without extension, of a document made from the quote:
 * '견적서_<거래처>_<공사명>_<YYMMDD>_R<rev>', and '[내부] 원가계산서_...' for the internal cost workbook.
 * '_초안' is added unless the quote is final, or as `draft` says when it is given (a final quote made on a PC that
 * cannot make the official documents is still a draft). Customer and project are cut as in workFileName; a missing
 * or invalid date is written as '000000', a missing revision as R0.
 * @param {object} quote
 * @param {object} [options]
 * @param {boolean} [options.internal]  true for the internal cost workbook
 * @param {boolean} [options.draft]  with or without '_초안'; default: unless the quote is final
 * @returns {string}  e.g. '견적서_테스트산업(주)_조립라인 컨베이어 이설 공사_261203_R0_초안'
 */
export function outputBaseName(quote, options) {
  const prefix = options?.internal === true ? INTERNAL_PREFIX : QUOTE_PREFIX;
  const customer = safeFilePart(quote?.header?.customer, CUSTOMER_MAX_LEN);
  const project = safeFilePart(quote?.header?.project, PROJECT_MAX_LEN);
  const date = isoToYymmdd(quote?.header?.date) || NO_DATE;
  const rev = Number.isSafeInteger(quote?.meta?.rev) && quote.meta.rev >= 0 ? quote.meta.rev : 0;
  const isDraft = typeof options?.draft === 'boolean' ? options.draft : quote?.meta?.status !== 'final';
  const draft = isDraft ? DRAFT_SUFFIX : '';
  return `${prefix}_${customer}_${project}_${date}_R${rev}${draft}`;
}
