// Numbers, money and dates.
// Money is integer won. Quantities are integer milli-units (three decimals). Rounding follows Excel ROUND:
// half away from zero. Products go through BigInt so that no intermediate value loses precision.

export const MAX_WON = 999_999_999_999_999;
const MAX_QTY_MILLI = 9_999_999_999_999;
const DAY_MS = 86_400_000;
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

/** Full-width forms, odd minus signs and currency marks typed or pasted by users -> plain ASCII. */
function toAscii(text) {
  return String(text ?? '')
    .replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/\u3000/g, ' ')
    .replace(/[−‒–—﹣]/g, '-');
}

// A sign, the whole part and the decimals. Commas and white space are taken only as thousands separators: the whole
// part is plain digits, or 1-3 digits (no leading 0) followed by groups of exactly three, all set off by commas or all
// by single spaces. '1,5', '1,00', '12,34,567', '1,2345', ',123' and '123,' are not numbers.
const NUMBER_TEXT = /^([+-]?)\s*(\d*|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d{0,2}(?:\s\d{3})+)(?:\.(\d*))?$/;

function splitNumber(text) {
  const s = toAscii(text).trim();
  if (s === '') return { empty: true };
  const m = NUMBER_TEXT.exec(s);
  if (!m || (m[2] === '' && (m[3] === undefined || m[3] === ''))) return { nan: true };
  const int = m[2].replace(/[\s,]/g, '');
  return { neg: m[1] === '-', int: int.replace(/^0+(?=\d)/, '') || '0', frac: (m[3] || '').replace(/0+$/, '') };
}

/**
 * Quantity or rate text -> integer milli-units. Thousands separators (commas, or spaces) only between groups of three
 * digits: '1,234.5' is read, '1,5' is reason 'nan'.
 */
export function parseDecimal(text, maxDecimals = 3) {
  const p = splitNumber(text);
  if (p.empty) return { ok: false, reason: 'empty' };
  if (p.nan) return { ok: false, reason: 'nan' };
  if (p.frac.length > Math.min(maxDecimals, 3)) return { ok: false, reason: 'decimals' };
  if (p.int.length > 10) return { ok: false, reason: 'range' };
  const abs = Number(p.int) * 1000 + Number((p.frac + '000').slice(0, 3));
  if (abs > MAX_QTY_MILLI) return { ok: false, reason: 'range' };
  return { ok: true, milli: p.neg && abs !== 0 ? -abs : abs };
}

/**
 * Money text -> integer won. Accepts thousands separators (commas, or spaces, between groups of three digits), a won
 * sign or "원", full-width digits.
 */
export function parseMoney(text) {
  const cleaned = toAscii(text).replace(/[₩￦\\]/g, '').replace(/원\s*$/, '');
  const p = splitNumber(cleaned);
  if (p.empty) return { ok: false, reason: 'empty' };
  if (p.nan) return { ok: false, reason: 'nan' };
  if (p.frac !== '') return { ok: false, reason: 'decimals' };
  if (p.int.length > 15) return { ok: false, reason: 'range' };
  const abs = Number(p.int);
  if (abs > MAX_WON) return { ok: false, reason: 'range' };
  return { ok: true, value: p.neg && abs !== 0 ? -abs : abs };
}

function groupDigits(digits) {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Integer -> "1,234,567". Non-finite input gives ''. */
export function formatInt(n) {
  if (!Number.isFinite(n)) return '';
  const r = Math.round(n);
  const digits = groupDigits(String(Math.abs(r)));
  return r < 0 ? `-${digits}` : digits;
}

/** Milli-units -> shortest decimal text: 2500 -> "2.5", 10000 -> "10". */
export function milliToText(milli, { group = true } = {}) {
  if (!Number.isFinite(milli)) return '';
  const m = Math.round(milli);
  const abs = Math.abs(m);
  const int = String(Math.floor(abs / 1000));
  const frac = String(abs % 1000).padStart(3, '0').replace(/0+$/, '');
  const body = (group ? groupDigits(int) : int) + (frac ? `.${frac}` : '');
  return m < 0 ? `-${body}` : body;
}

/** How many decimals a milli-unit value needs (0..3). */
export function decimalsOfMilli(milli) {
  const r = Math.abs(Math.round(milli)) % 1000;
  if (r === 0) return 0;
  if (r % 100 === 0) return 1;
  if (r % 10 === 0) return 2;
  return 3;
}

/** ROUND(a * b / den, 0) in exact integer arithmetic, half away from zero. All arguments are integers, den > 0. */
export function mulDivRound(a, b, den) {
  if (!Number.isInteger(a) || !Number.isInteger(b) || !Number.isInteger(den) || den <= 0) {
    throw new TypeError('mulDivRound: integer arguments and a positive divisor are required');
  }
  const product = BigInt(a) * BigInt(b);
  const d = BigInt(den);
  const neg = product < 0n;
  const abs = neg ? -product : product;
  const q = (abs * 2n + d) / (d * 2n);
  return Number(neg ? -q : q);
}

/** Excel ROUND / ROUNDDOWN / ROUNDUP of an integer to a multiple of `unit` (1000, 10000, ...). */
export function roundToUnit(value, unit, mode) {
  if (!Number.isInteger(value) || !Number.isInteger(unit) || unit <= 0) {
    throw new TypeError('roundToUnit: integer value and a positive integer unit are required');
  }
  const abs = Math.abs(value);
  const rem = abs % unit;
  let base = abs - rem;
  if (mode === 'round') {
    if (rem * 2 >= unit) base += unit;
  } else if (mode === 'ceil') {
    if (rem > 0) base += unit;
  } else if (mode !== 'floor') {
    throw new TypeError(`roundToUnit: unknown mode ${mode}`);
  }
  return value < 0 && base !== 0 ? -base : base;
}

function parseIso(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return { y, mo, d, t };
}

/** 'YYYY-MM-DD' -> Excel date serial (1900 system). NaN when the text is not a real date. */
export function toDateSerial(iso) {
  const p = parseIso(iso);
  return p ? Math.round((p.t - EXCEL_EPOCH) / DAY_MS) : NaN;
}

/** Excel date serial -> 'YYYY-MM-DD' ('' when the serial is not a finite number). */
export function fromDateSerial(serial) {
  if (!Number.isFinite(serial)) return '';
  const d = new Date(EXCEL_EPOCH + Math.floor(serial) * DAY_MS);
  const y = String(d.getUTCFullYear()).padStart(4, '0');
  return `${y}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/** Whether the text is a real calendar date written as 'YYYY-MM-DD'. */
export function isIsoDate(iso) {
  return parseIso(iso) !== null;
}

/** Today's date on this computer's clock (never UTC: a quote written at 08:00 KST must not get yesterday's date). */
export function todayLocalISO(now = new Date()) {
  const y = String(now.getFullYear()).padStart(4, '0');
  return `${y}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** '2026-12-03' -> '2026년 12월 3일' ('' for anything that is not a date). */
export function isoToKoreanDate(iso) {
  const p = parseIso(iso);
  return p ? `${p.y}년 ${p.mo}월 ${p.d}일` : '';
}

/** '2026-12-03' -> '261203' (file names). '' for anything that is not a date. */
export function isoToYymmdd(iso) {
  const p = parseIso(iso);
  if (!p) return '';
  return String(p.y % 100).padStart(2, '0') + String(p.mo).padStart(2, '0') + String(p.d).padStart(2, '0');
}

/** Percent with up to three decimals -> integer thousandths of a percent (3 -> 3000, 2.5 -> 2500). */
export function pctToMilli(pct) {
  return Math.round(Number(pct) * 1000);
}
