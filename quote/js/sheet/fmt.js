// Number formats of the documents: the Excel format code of a cell and the text Excel shows for a value in it.
// The workbook carries fmtCode(), the paper view prints fmtText(); both come from the same Fmt object, so the
// sheet and the paper show the same characters.
//
//   Fmt = { k: 'general' }             General            number as short as it can be shown, text as it is
//       | { k: 'text' }                @                  as it is
//       | { k: 'int' }                 #,##0              1,234   -1,234
//       | { k: 'num', d: 1|2|3 }       #,##0.0 ...        fixed d decimals
//       | { k: 'acct' }                accounting         1,234   -1,234   zero is "-"
//       | { k: 'unit', unit, d: 0..3 } #,##0"M/D" ...     10M/D   2.5SET
//       | { k: 'date' }                yyyy"년" m"월" d"일"  2026년 12월 3일 from a date serial
//       | { k: 'paren' }               ##\)               1)
//
// A cell without a format (null or undefined) is General.

import { fromDateSerial, isoToKoreanDate } from '../core/num.js';

const KINDS = new Set(['general', 'text', 'int', 'num', 'acct', 'unit', 'date', 'paren']);
const CODE_ACCT = '_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-';
const CODE_DATE = 'yyyy"년" m"월" d"일"';
const CODE_PAREN = '##\\)';
const MAX_DECIMALS = 9;
// Excel refuses a format code longer than 255 characters; 100 characters of unit stay well below that.
const MAX_UNIT_CHARS = 100;
const LAST_DATE_SERIAL = 2958465; // 9999-12-31, the last date Excel knows
const NOT_A_DATE = '########'; // what Excel shows for a date it cannot display

function kindOf(fmt) {
  if (fmt === null || fmt === undefined) return 'general';
  if (typeof fmt !== 'object' || !KINDS.has(fmt.k)) {
    throw new TypeError(`unknown number format: ${typeof fmt === 'object' ? JSON.stringify(fmt) : String(fmt)}`);
  }
  return fmt.k;
}

function decimalsOf(fmt) {
  const d = fmt.d ?? 0;
  if (!Number.isInteger(d) || d < 0 || d > MAX_DECIMALS) {
    throw new TypeError(`number format decimals must be a whole number from 0 to ${MAX_DECIMALS}, got ${String(d)}`);
  }
  return d;
}

/** The unit as it goes between the quotes of the format code: no quote marks, no control characters, not too long. */
function unitOf(fmt) {
  const clean = String(fmt.unit ?? '').replace(/["\u0000-\u001f\u007f]/g, '');
  return Array.from(clean).slice(0, MAX_UNIT_CHARS).join('');
}

function numberCode(d) {
  return d ? `#,##0.${'0'.repeat(d)}` : '#,##0';
}

/**
 * Excel number-format code of a format.
 * @param {object|null|undefined} fmt a Fmt; null or undefined is General
 * @returns {string} e.g. '#,##0', '#,##0.0"M/D"', 'yyyy"년" m"월" d"일"'
 * @throws {TypeError} when the format is not one of the kinds above or its decimals are not 0..9
 */
export function fmtCode(fmt) {
  switch (kindOf(fmt)) {
    case 'general':
      return 'General';
    case 'text':
      return '@';
    case 'int':
      return numberCode(0);
    case 'num':
      return numberCode(decimalsOf(fmt));
    case 'acct':
      return CODE_ACCT;
    case 'unit': {
      const unit = unitOf(fmt);
      return numberCode(decimalsOf(fmt)) + (unit ? `"${unit}"` : '');
    }
    case 'date':
      return CODE_DATE;
    default:
      return CODE_PAREN;
  }
}

/**
 * |value| with the 15 significant digits Excel works with when it shows a number: |value| = digits x 10^exp.
 * Rounding on these digits (not on the binary value) is what makes 1.005 show as 1.01 in a two-decimal format.
 */
function decimalOf(abs) {
  const [mantissa, exponent] = abs.toExponential(14).split('e');
  return { digits: BigInt(mantissa.replace('.', '')), exp: Number(exponent) - 14 };
}

/** |value| counted in units of 10^-d, rounded half away from zero (BigInt). */
function scaled(abs, d) {
  const { digits, exp } = decimalOf(abs);
  const shift = exp + d;
  if (shift >= 0) return digits * 10n ** BigInt(shift);
  const divisor = 10n ** BigInt(-shift);
  const whole = digits / divisor;
  return (digits % divisor) * 2n >= divisor ? whole + 1n : whole;
}

/** |value| with exactly d decimals, optionally with thousands separators. */
function fixed(abs, d, group) {
  const text = scaled(abs, d).toString().padStart(d + 1, '0');
  const whole = d ? text.slice(0, -d) : text;
  const shown = group ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : whole;
  return d ? `${shown}.${text.slice(-d)}` : shown;
}

function trimZeros(text) {
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text;
}

/** Excel's exponent form in General: at most six significant digits, e.g. 1.23457E+11, 1E-10. */
function scientific(digits, magnitude) {
  const divisor = 1000000000n;
  let lead = digits / divisor;
  if ((digits % divisor) * 2n >= divisor) lead += 1n;
  let power = magnitude;
  if (lead === 1000000n) {
    lead = 100000n;
    power += 1;
  }
  const text = lead.toString();
  const fraction = text.slice(1).replace(/0+$/, '');
  const exponent = String(Math.abs(power)).padStart(2, '0');
  return `${text[0]}${fraction ? `.${fraction}` : ''}E${power < 0 ? '-' : '+'}${exponent}`;
}

/**
 * A number in the General format, the way Excel shows it in a cell that is wide enough: at most 11 characters
 * of digits and decimal point, trailing zeros dropped, exponent form for 12 or more digits and for small
 * numbers that need more than nine decimals.
 */
function generalText(value) {
  if (value === 0) return '0';
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  const { digits, exp } = decimalOf(abs);
  const magnitude = exp + 14; // 10^magnitude <= abs < 10^(magnitude + 1)
  if (magnitude >= 11) return sign + scientific(digits, magnitude);
  if (magnitude >= -4) {
    const text = trimZeros(fixed(abs, magnitude >= 0 ? Math.max(0, 9 - magnitude) : 9, false));
    // rounding can carry into a twelfth digit: 99999999999.6 is shown as 1E+11
    return sign + (text.length > 11 && !text.includes('.') ? scientific(digits, magnitude) : text);
  }
  const millionths = scaled(abs, 12);
  if (millionths !== 0n && millionths % 1000n === 0n) return sign + trimZeros(fixed(abs, 9, false));
  return sign + scientific(digits, magnitude);
}

/** A date serial of the 1900 system as Excel shows it, including its day 0 and its 29 February 1900. */
function dateText(serial) {
  const day = Math.floor(serial);
  if (day < 0 || day > LAST_DATE_SERIAL) return NOT_A_DATE;
  if (day === 0) return '1900년 1월 0일';
  if (day === 60) return '1900년 2월 29일';
  return isoToKoreanDate(fromDateSerial(day < 60 ? day + 1 : day));
}

/**
 * The text Excel shows for a value in a cell with this format (used by the paper view).
 * Strings come back unchanged whatever the format, null and undefined give '', true and false give TRUE and FALSE.
 * Numbers are rounded to the decimals of the format half away from zero, on their decimal digits as Excel does;
 * the minus sign follows the real value, so -0.4 in an integer format is "-0". The accounting format shows
 * "-" for zero and is returned without its padding (Excel puts the minus sign at the left edge of the cell and
 * leaves about one character free on the right).
 * @param {object|null|undefined} fmt a Fmt; null or undefined is General
 * @param {string|number|boolean|null|undefined} value
 * @returns {string}
 * @throws {TypeError} for a number in a format that is not one of the kinds above
 */
export function fmtText(fmt, value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value !== 'number' || !Number.isFinite(value)) return '';
  const kind = kindOf(fmt);
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  switch (kind) {
    case 'general':
    case 'text':
      return generalText(value);
    case 'int':
      return sign + fixed(abs, 0, true);
    case 'num':
      return sign + fixed(abs, decimalsOf(fmt), true);
    case 'acct':
      return value === 0 ? '-' : sign + fixed(abs, 0, true);
    case 'unit':
      return sign + fixed(abs, decimalsOf(fmt), true) + unitOf(fmt);
    case 'date':
      return dateText(value);
    default: {
      const digits = scaled(abs, 0);
      return `${sign}${digits === 0n ? '' : digits.toString()})`;
    }
  }
}
