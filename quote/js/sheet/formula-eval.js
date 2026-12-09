// Formula evaluator for the part of the Excel formula language this app writes and reads back.
//
// It proves that the cached numbers of a workbook are what a spreadsheet program shows after recalculating
// (verifyWorkbook), fills in values a workbook does not carry (evalFormula, recalcWorkbook), and it runs unchanged
// in Node and in the browser. Formulas are parsed and walked here; no text is ever executed as code.
//
// Grammar
//   numbers (12, 0.5, .5, 1E3), "text" (two quotes stand for one), TRUE / FALSE, error values (#DIV/0!, #REF!, ...)
//   + - * / &, comparisons = <> < > <= >=, unary - and +, postfix %, parentheses
//   cell references A1, $A$1, Sheet1!A1, '시트 이름'!A1 (two apostrophes stand for one)
//   ranges A1:B3, as arguments of SUM and SUBTOTAL only
//   SUBTOTAL(9, ...) - a sum that leaves out the cells whose own formula uses SUBTOTAL (as Excel does); other
//   function numbers are not supported. It needs to know the formulas of the cells it sums (ctx.formula)
//   SUM, ROUND, ROUNDUP, ROUNDDOWN, TRUNC, TEXT(value, "#,##0" or "0"), IF(condition, then, else),
//   IFERROR(value, fallback) - the fallback stands in for an Excel error value only; a formula this evaluator
//   cannot read or does not support stays an error, because Excel might show a value there
//   Anything else (^, defined names, whole columns, other functions, array constants) is an error, never a guess.
//
// Values
//   A value is a number, a text, TRUE / FALSE, an empty cell (null) or an error ({ error }). Errors pass through
//   operators and functions the way Excel error values do. An empty cell is 0 in arithmetic and '' in &.
//   Text is never read as a number: "3"+1 is #VALUE!, and SUM skips text and logical values inside a range.
//
// Numbers
//   Excel stores binary doubles but shows, compares and rounds them at 15 significant decimal digits: 45*0.7 is
//   31.499999999999996 in binary, yet ROUND(45*0.7,0) is 32. So ROUND, ROUNDUP, ROUNDDOWN and TEXT first take the
//   number at 15 significant digits and then round that decimal number exactly (half away from zero, up or down),
//   and & writes numbers with those 15 digits. A fixed small nudge before rounding would not do: it is too small
//   for large amounts (2,684,387,500 x 0.7 / 100 is 18790712.499999996) and it would push ROUNDUP of an exact
//   multiple one step up. Whenever the exact result has at most 15 significant digits, the outcome equals exact
//   integer arithmetic (core/num.js: mulDivRound, roundToUnit). Not every amount of this app is that short: a row
//   amount of 10^12 won or more with a quantity of three decimals needs 16 or more digits (1,234,567,890,123.499),
//   and its 15-digit value can round to the other whole number (Excel works with the same 15 digits). verifyWorkbook
//   then reports the cell.

const MAX_ROW = 1048575;            // last row and last column of a worksheet, 0-based (XFD1048576)
const MAX_COL = 16383;
const MAX_NESTING = 64;             // parentheses and function calls inside one another, the limit Excel has
const MAX_RANGE_CELLS = 1000000;    // evalFormula cannot know where a sheet ends: larger ranges are refused
const MAX_PLACES = 400;             // ROUND digits beyond this change nothing (doubles end near 1e308 and 5e-324)
const TOLERANCE = 1e-6;             // verifyWorkbook: a cached and a recalculated number may differ by this much

// Why a formula could not be read or calculated. Excel's own error values (#DIV/0!, #VALUE!, #NUM!, #REF!, ...)
// are returned as they are; these sentences cover everything Excel has no error value for.
const REASON = Object.freeze({
  syntax: '수식을 읽지 못했습니다',
  nesting: '수식의 괄호가 너무 깊습니다',
  func: '지원하지 않는 함수입니다',          // followed by ": NAME"
  name: '지원하지 않는 이름입니다',          // followed by ": name"
  args: '함수 인수의 개수가 맞지 않습니다',
  format: '지원하지 않는 TEXT 서식입니다',
  range: '참조 범위가 너무 큽니다',
  cycle: '순환 참조입니다',
  source: '셀 값을 읽을 수 없습니다',
  failed: '수식을 계산하지 못했습니다',
});

const BINARY_LEVELS = [['=', '<>', '<', '>', '<=', '>='], ['&'], ['+', '-'], ['*', '/']];   // loosest first

const SPACE = /\s+/y;
const NUMBER = /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const WORD = /[\p{L}_$][\p{L}\p{N}_.$]*/uy;
const ERROR_VALUE = /#(?:DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|NULL!)/iy;
const OPERATOR = /<=|>=|<>|[-+*\/&=<>(),:!%]/y;
const CELL = /^\$?([A-Za-z]{1,3})\$?([1-9][0-9]{0,6})$/;
const THOUSANDS = /\B(?=(\d{3})+(?!\d))/g;

const NO_SHEET = Symbol('no sheet');

/** A formula that cannot be read or calculated. The message becomes { error } where the module is left. */
class FormulaError extends Error {}

const fail = (reason) => ({ error: reason });
const isErr = (value) => value !== null && typeof value === 'object';
const failure = (err) => fail(err instanceof FormulaError ? err.message : REASON.failed);

/** Result of arithmetic -> value: an overflow is #NUM!, and -0 is 0. */
function clean(x) {
  if (!Number.isFinite(x)) return fail('#NUM!');
  return x === 0 ? 0 : x;
}

/** Whatever a cell holds -> a value of the evaluator. */
function inputValue(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return clean(raw);
  if (typeof raw === 'string' || typeof raw === 'boolean') return raw;
  if (typeof raw === 'object' && typeof raw.error === 'string' && raw.error !== '') return fail(raw.error);
  return fail('#VALUE!');
}

/** What a formula shows when its result is an empty cell: 0. */
const finish = (value) => (value === null ? 0 : value);

// ---------------------------------------------------------------------------------------------------------------
// A1 references (kept here so that this module stands alone)
// ---------------------------------------------------------------------------------------------------------------

function colName(c) {
  let name = '';
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

function cellRef(r, c) {
  return `${colName(c)}${r + 1}`;
}

/** 'H16', '$H$16' -> { r: 15, c: 7 }; null when the word is not a cell of a worksheet. */
function parseCell(word) {
  const m = CELL.exec(word);
  if (m === null) return null;
  let col = 0;
  for (const ch of m[1].toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  const row = Number(m[2]);
  return col - 1 <= MAX_COL && row - 1 <= MAX_ROW ? { r: row - 1, c: col - 1 } : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Text -> tokens -> tree
// ---------------------------------------------------------------------------------------------------------------

/** Reads "..." or '...' starting at `start`; a doubled quote inside stands for one quote. */
function readQuoted(text, start, quote) {
  let value = '';
  let from = start + 1;
  for (;;) {
    const end = text.indexOf(quote, from);
    if (end < 0) throw new FormulaError(REASON.syntax);
    value += text.slice(from, end);
    if (text[end + 1] !== quote) return { value, next: end + 1 };
    value += quote;
    from = end + 2;
  }
}

/** Formula text -> [{ kind: 'num'|'str'|'sheet'|'word'|'op'|'err'|'end', value }]. */
function tokenize(text) {
  const tokens = [];
  let pos = 0;
  const take = (pattern) => {
    pattern.lastIndex = pos;
    const m = pattern.exec(text);
    if (m === null) return null;
    pos = pattern.lastIndex;
    return m[0];
  };
  take(SPACE);
  if (text[pos] === '=') pos += 1;          // "=E4*D4" is read like "E4*D4"
  for (;;) {
    take(SPACE);
    if (pos >= text.length) break;
    const ch = text[pos];
    let found;
    if (ch === '"') {
      const quoted = readQuoted(text, pos, '"');
      tokens.push({ kind: 'str', value: quoted.value });
      pos = quoted.next;
    } else if (ch === "'") {
      const quoted = readQuoted(text, pos, "'");
      if (quoted.value === '') throw new FormulaError(REASON.syntax);
      tokens.push({ kind: 'sheet', value: quoted.value });
      pos = quoted.next;
    } else if ((found = take(NUMBER)) !== null) {
      const value = Number(found);
      tokens.push(Number.isFinite(value) ? { kind: 'num', value } : { kind: 'err', value: '#NUM!' });
    } else if ((found = take(WORD)) !== null) {
      tokens.push({ kind: 'word', value: found });
    } else if ((found = take(ERROR_VALUE)) !== null) {
      tokens.push({ kind: 'err', value: found.toUpperCase() });
    } else if ((found = take(OPERATOR)) !== null) {
      tokens.push({ kind: 'op', value: found });
    } else {
      throw new FormulaError(REASON.syntax);
    }
  }
  tokens.push({ kind: 'end', value: '' });
  return tokens;
}

/**
 * Formula text -> tree. Nodes: { t: 'lit', v } | { t: 'err', code } | { t: 'ref', sheet, r, c } |
 * { t: 'range', sheet, r1, c1, r2, c2 } | { t: 'neg', x, odd } | { t: 'pct', x, n } | { t: 'bin', op, a, b } |
 * { t: 'call', name, args }. `sheet` is null for a reference to the formula's own sheet.
 * Chains of one operator (1+2+3+...) become left-deep trees; everything else is at most MAX_NESTING deep.
 */
function parse(text) {
  const tokens = tokenize(text);
  let pos = 0;
  let depth = 0;

  const isOp = (value) => tokens[pos].kind === 'op' && tokens[pos].value === value;
  const expect = (value) => {
    if (!isOp(value)) throw new FormulaError(REASON.syntax);
    pos += 1;
  };

  function expression() {
    depth += 1;
    if (depth > MAX_NESTING) throw new FormulaError(REASON.nesting);
    const node = binary(0);
    depth -= 1;
    return node;
  }

  function binary(level) {
    if (level === BINARY_LEVELS.length) return percent();
    let node = binary(level + 1);
    while (tokens[pos].kind === 'op' && BINARY_LEVELS[level].includes(tokens[pos].value)) {
      const op = tokens[pos].value;
      pos += 1;
      node = { t: 'bin', op, a: node, b: binary(level + 1) };
    }
    return node;
  }

  function percent() {
    const x = unary();
    let n = 0;
    while (isOp('%')) {
      pos += 1;
      n += 1;
    }
    return n === 0 ? x : { t: 'pct', x, n };
  }

  // A run of signs is one node: "--3" and "-+-3" are 3 as a number, "+x" is x untouched.
  function unary() {
    let minus = 0;
    while (isOp('-') || isOp('+')) {
      if (tokens[pos].value === '-') minus += 1;
      pos += 1;
    }
    const x = primary();
    return minus === 0 ? x : { t: 'neg', x, odd: minus % 2 === 1 };
  }

  function primary() {
    const token = tokens[pos];
    if (token.kind === 'num' || token.kind === 'str') {
      pos += 1;
      return { t: 'lit', v: token.value };
    }
    if (token.kind === 'err') {
      pos += 1;
      return { t: 'err', code: token.value };
    }
    if (token.kind === 'sheet') {
      pos += 1;
      expect('!');
      return reference(token.value);
    }
    if (token.kind === 'word') {
      pos += 1;
      if (isOp('(')) return call(token.value.toUpperCase());
      if (isOp('!')) {
        pos += 1;
        return reference(token.value);
      }
      const cell = parseCell(token.value);
      if (cell !== null) return cellOrRange(null, cell);
      const upper = token.value.toUpperCase();
      if (upper === 'TRUE' || upper === 'FALSE') return { t: 'lit', v: upper === 'TRUE' };
      throw new FormulaError(`${REASON.name}: ${token.value}`);
    }
    if (isOp('(')) {
      pos += 1;
      const inner = expression();     // the inner node itself, so SUM((A1:A3)) still sees a range
      expect(')');
      return inner;
    }
    throw new FormulaError(REASON.syntax);
  }

  function reference(sheet) {
    const token = tokens[pos];
    const cell = token.kind === 'word' ? parseCell(token.value) : null;
    if (cell === null) throw new FormulaError(REASON.syntax);
    pos += 1;
    return cellOrRange(sheet, cell);
  }

  function cellOrRange(sheet, first) {
    if (!isOp(':')) return { t: 'ref', sheet, r: first.r, c: first.c };
    pos += 1;
    const token = tokens[pos];
    const last = token.kind === 'word' ? parseCell(token.value) : null;
    if (last === null) throw new FormulaError(REASON.syntax);
    pos += 1;
    return {
      t: 'range',
      sheet,
      r1: Math.min(first.r, last.r),
      c1: Math.min(first.c, last.c),
      r2: Math.max(first.r, last.r),
      c2: Math.max(first.c, last.c),
    };
  }

  function call(name) {
    pos += 1;                         // the opening parenthesis
    const args = [];
    if (isOp(')')) {
      pos += 1;
      return { t: 'call', name, args };
    }
    for (;;) {
      args.push(expression());
      if (isOp(',')) {
        pos += 1;
        continue;
      }
      expect(')');
      return { t: 'call', name, args };
    }
  }

  const tree = expression();
  if (tokens[pos].kind !== 'end') throw new FormulaError(REASON.syntax);
  return tree;
}

// ---------------------------------------------------------------------------------------------------------------
// Numbers the way Excel sees them: 15 significant decimal digits
// ---------------------------------------------------------------------------------------------------------------

/** A positive number -> its 15 significant digits 'd1...d15' and the power of ten of d1. */
function decimalOf(x) {
  const [mantissa, exponent] = x.toExponential(14).split('e');
  return { digits: mantissa.replace('.', ''), exponent: Number(exponent) };
}

/**
 * Rounds x to `places` decimals (negative: to tens, hundreds, ...) on its 15-digit decimal value.
 * mode 'half' rounds half away from zero, 'up' away from zero, 'down' towards zero.
 */
function roundDecimal(x, places, mode) {
  if (x === 0 || (places >= 0 && Number.isInteger(x))) return x;
  const { digits, exponent } = decimalOf(Math.abs(x));
  const whole = Number(digits);                 // below 10^15, exact
  const shift = exponent - 14 + places;         // |x| x 10^places = whole x 10^shift
  let count;
  let scale = -places;
  if (shift >= 0) {
    count = whole;                              // nothing to cut off
    scale = exponent - 14;
  } else if (shift < -15) {
    count = mode === 'up' ? 1 : 0;              // |x| x 10^places is below 0.1
  } else {
    const unit = Number(`1e${-shift}`);         // 10 ... 10^15, exact
    const rest = whole % unit;
    count = (whole - rest) / unit;
    if (mode === 'up' ? rest > 0 : mode === 'half' && rest * 2 >= unit) count += 1;
  }
  const result = Number(`${count}e${scale}`);
  return x < 0 ? -result : result;
}

/** A whole number, zero or more -> its digits without an exponent. */
function wholeDigits(n) {
  if (n < 1e15) return String(n);
  const { digits, exponent } = decimalOf(n);
  return digits + '0'.repeat(exponent - 14);
}

/** Number -> the text Excel joins with &: up to 15 significant digits, an exponent only when 20 characters do not do. */
function numberText(x) {
  if (x === 0) return '0';
  const { digits: all, exponent } = decimalOf(Math.abs(x));
  const digits = all.replace(/0+$/, '');
  let body;
  if (exponent >= digits.length - 1) body = digits + '0'.repeat(exponent - digits.length + 1);
  else if (exponent >= 0) body = `${digits.slice(0, exponent + 1)}.${digits.slice(exponent + 1)}`;
  else body = `0.${'0'.repeat(-exponent - 1)}${digits}`;
  if (body.length > 20) {
    const fraction = digits.length > 1 ? `.${digits.slice(1)}` : '';
    body = `${digits[0]}${fraction}E${exponent < 0 ? '-' : '+'}${String(Math.abs(exponent)).padStart(2, '0')}`;
  }
  return x < 0 ? `-${body}` : body;
}

// ---------------------------------------------------------------------------------------------------------------
// Evaluation. `host` gives access to cells:
//   open(sheetName | null) -> a sheet handle, or NO_SHEET     (null = the sheet the formula is on)
//   read(handle, r, c)     -> value
//   clip(handle, range)    -> { r2, c2 }, the last row and column of the range worth visiting
// ---------------------------------------------------------------------------------------------------------------

function toNumber(value) {
  if (typeof value === 'number') return value;
  if (value === null) return 0;
  if (typeof value === 'boolean') return value ? 1 : 0;
  return fail('#VALUE!');
}

function toText(value) {
  if (typeof value === 'string') return value;
  if (value === null) return '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return numberText(value);
}

function toBool(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (value === null) return false;
  const word = value.toUpperCase();
  if (word === 'TRUE') return true;
  if (word === 'FALSE') return false;
  return fail('#VALUE!');
}

const KIND_ORDER = { number: 0, string: 1, boolean: 2 };      // any number < any text < FALSE < TRUE

function emptyLike(other) {
  if (typeof other === 'string') return '';
  return typeof other === 'boolean' ? false : 0;
}

/** Excel's order of two values (neither is an error): negative, zero or positive. */
function compare(a, b) {
  const x = a === null ? emptyLike(b) : a;
  const y = b === null ? emptyLike(a) : b;
  if (typeof x !== typeof y) return KIND_ORDER[typeof x] - KIND_ORDER[typeof y];
  if (x === y) return 0;
  if (typeof x === 'number') {
    const p = Number(x.toPrecision(15));        // 0.1+0.2 equals 0.3, as it does in Excel
    const q = Number(y.toPrecision(15));
    if (p === q) return 0;
    return p < q ? -1 : 1;
  }
  if (typeof x === 'string') {
    const p = x.toLowerCase();
    const q = y.toLowerCase();
    if (p === q) return 0;
    return p < q ? -1 : 1;
  }
  return x ? 1 : -1;
}

function applyBinary(op, a, b) {
  if (isErr(a)) return a;
  if (isErr(b)) return b;
  if (op === '&') return toText(a) + toText(b);
  if (op === '+' || op === '-' || op === '*' || op === '/') {
    const x = toNumber(a);
    if (isErr(x)) return x;
    const y = toNumber(b);
    if (isErr(y)) return y;
    if (op === '+') return clean(x + y);
    if (op === '-') return clean(x - y);
    if (op === '*') return clean(x * y);
    return y === 0 ? fail('#DIV/0!') : clean(x / y);
  }
  const order = compare(a, b);
  switch (op) {
    case '=': return order === 0;
    case '<>': return order !== 0;
    case '<': return order < 0;
    case '>': return order > 0;
    case '<=': return order <= 0;
    default: return order >= 0;
  }
}

function numberOf(node, host) {
  const value = evalNode(node, host);
  return isErr(value) ? value : toNumber(value);
}

function sum(args, host, skip = null) {
  if (args.length === 0) return fail(REASON.args);
  let total = 0;
  for (const arg of args) {
    if (arg.t === 'ref' || arg.t === 'range') {
      // Cells: only numbers count; text, logical values and empty cells are skipped; an error ends the sum.
      const sheet = host.open(arg.sheet);
      if (sheet === NO_SHEET) return fail('#REF!');
      const single = arg.t === 'ref';
      const r1 = single ? arg.r : arg.r1;
      const c1 = single ? arg.c : arg.c1;
      const last = single ? { r2: arg.r, c2: arg.c } : host.clip(sheet, arg);
      for (let r = r1; r <= last.r2; r++) {
        for (let c = c1; c <= last.c2; c++) {
          if (skip !== null && skip(sheet, r, c)) continue;
          const value = host.read(sheet, r, c);
          if (typeof value === 'number') total += value;
          else if (isErr(value)) return value;
        }
      }
    } else {
      const x = numberOf(arg, host);
      if (isErr(x)) return x;
      total += x;
    }
  }
  return clean(total);
}

const SUBTOTAL_IN = /(^|[^A-Z0-9_.])SUBTOTAL\s*\(/i;

/** SUBTOTAL(9, ...): SUM without the cells whose formula uses SUBTOTAL itself (subtotals inside a total). */
function subtotal(args, host) {
  if (args.length < 2) return fail(REASON.args);
  const kind = numberOf(args[0], host);
  if (isErr(kind)) return kind;
  if (kind !== 9) return fail(`${REASON.func}: SUBTOTAL(${numberText(kind)})`);
  if (typeof host.formula !== 'function') return fail(REASON.source);
  const skip = (sheet, r, c) => {
    const f = host.formula(sheet, r, c);
    return typeof f === 'string' && SUBTOTAL_IN.test(f);
  };
  return sum(args.slice(1), host, skip);
}

/** ROUND, ROUNDUP, ROUNDDOWN and TRUNC: the number of xNode to the digits of digitsNode (0 when it is null). */
function roundBy(xNode, digitsNode, host, mode) {
  const x = numberOf(xNode, host);
  if (isErr(x)) return x;
  const digits = digitsNode === null ? 0 : numberOf(digitsNode, host);
  if (isErr(digits)) return digits;
  const places = Math.max(-MAX_PLACES, Math.min(MAX_PLACES, Math.trunc(digits)));
  return clean(roundDecimal(x, places, mode));
}

function round(args, host, mode) {
  if (args.length !== 2) return fail(REASON.args);
  return roundBy(args[0], args[1], host, mode);
}

/** TRUNC(number, [digits]): towards zero, as ROUNDDOWN does. */
function truncate(args, host) {
  if (args.length < 1 || args.length > 2) return fail(REASON.args);
  return roundBy(args[0], args.length === 2 ? args[1] : null, host, 'down');
}

/** IFERROR(value, fallback): the fallback only for an Excel error value (#DIV/0!, #VALUE!, ...). */
function ifError(args, host) {
  if (args.length !== 2) return fail(REASON.args);
  const value = evalNode(args[0], host);
  const excelError = isErr(value) && typeof value.error === 'string' && value.error.startsWith('#');
  return excelError ? evalNode(args[1], host) : value;
}

function formatText(args, host) {
  if (args.length !== 2) return fail(REASON.args);
  const value = evalNode(args[0], host);
  if (isErr(value)) return value;
  const format = evalNode(args[1], host);
  if (isErr(format)) return format;
  const pattern = toText(format);
  if (pattern !== '#,##0' && pattern !== '0') return fail(REASON.format);
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return toText(value);
  const x = value === null ? 0 : value;
  const whole = wholeDigits(roundDecimal(Math.abs(x), 0, 'half'));
  // The sign is that of the number itself: Excel shows -0.4 in the format "0" as "-0".
  return (x < 0 ? '-' : '') + (pattern === '0' ? whole : whole.replace(THOUSANDS, ','));
}

function choose(args, host) {
  if (args.length < 2 || args.length > 3) return fail(REASON.args);
  const condition = evalNode(args[0], host);
  if (isErr(condition)) return condition;
  const truth = toBool(condition);
  if (isErr(truth)) return truth;
  if (truth) return evalNode(args[1], host);          // only the branch that is taken is evaluated
  return args.length === 3 ? evalNode(args[2], host) : false;
}

const FUNCTIONS = new Map([
  ['SUM', sum],
  ['SUBTOTAL', subtotal],
  ['ROUND', (args, host) => round(args, host, 'half')],
  ['ROUNDUP', (args, host) => round(args, host, 'up')],
  ['ROUNDDOWN', (args, host) => round(args, host, 'down')],
  ['TRUNC', truncate],
  ['TEXT', formatText],
  ['IF', choose],
  ['IFERROR', ifError],
]);

/** Walks the left-deep chain of a binary node with a loop, so that 1+2+3+... of any length needs no deep recursion. */
function evalBinary(node, host) {
  const chain = [];
  let left = node;
  while (left.t === 'bin') {
    chain.push(left);
    left = left.a;
  }
  let value = evalNode(left, host);
  for (let i = chain.length - 1; i >= 0 && !isErr(value); i--) {
    value = applyBinary(chain[i].op, value, evalNode(chain[i].b, host));
  }
  return value;
}

/** Tree -> value (null for an empty cell). */
function evalNode(node, host) {
  switch (node.t) {
    case 'lit':
      return node.v;
    case 'err':
      return fail(node.code);
    case 'ref': {
      const sheet = host.open(node.sheet);
      return sheet === NO_SHEET ? fail('#REF!') : host.read(sheet, node.r, node.c);
    }
    case 'range':
      return fail('#VALUE!');                   // a range where one value is needed
    case 'neg': {
      const x = numberOf(node.x, host);
      return isErr(x) ? x : clean(node.odd ? -x : x);
    }
    case 'pct': {
      const x = numberOf(node.x, host);
      return isErr(x) ? x : clean(x / Number(`1e${2 * node.n}`));
    }
    case 'bin':
      return evalBinary(node, host);
    default: {
      const fn = FUNCTIONS.get(node.name);
      return fn === undefined ? fail(`${REASON.func}: ${node.name}`) : fn(node.args, host);
    }
  }
}

/** Cell access for evalFormula: the caller's get(sheetName, r, c). */
function callerHost(ctx) {
  const usable = ctx !== null && ctx !== undefined && typeof ctx.get === 'function';
  return {
    open: (name) => (name === null && usable ? ctx.sheet : name),
    read: usable ? (sheet, r, c) => inputValue(ctx.get(sheet, r, c)) : () => fail(REASON.source),
    formula: usable && typeof ctx.formula === 'function' ? (sheet, r, c) => ctx.formula(sheet, r, c) : undefined,
    clip: (sheet, range) => {
      const cells = (range.r2 - range.r1 + 1) * (range.c2 - range.c1 + 1);
      if (cells > MAX_RANGE_CELLS) throw new FormulaError(REASON.range);
      return range;
    },
  };
}

/**
 * Evaluates one formula. Never throws: whatever goes wrong comes back as { error }.
 *
 * @param {string} text Formula text, with or without the leading "=".
 * @param {{ sheet?: string, get?: function(string, number, number): *,
 *   formula?: function(string, number, number): (string|null) }} [ctx]
 *   `sheet` is the name of the sheet the formula is on; `get(sheetName, r, c)` returns the value of a cell
 *   (0-based row and column): a number, a text, true / false, null or undefined for an empty cell, or
 *   { error } for a cell that holds an error. A sheet name is passed the way the formula writes it, unquoted.
 *   Without `get`, formulas that need no cell still work. `formula(sheetName, r, c)` gives the formula text of a
 *   cell (null for none); SUBTOTAL needs it to leave out the subtotals inside its range.
 * @returns {number|string|boolean|{error: string}} The value Excel would show. A result that is an empty cell
 *   is 0; a comparison gives true or false. `error` is an Excel error value ('#DIV/0!', '#VALUE!', '#NUM!',
 *   '#REF!', ...) or a short Korean sentence for formulas this evaluator cannot read or does not support.
 */
export function evalFormula(text, ctx) {
  try {
    if (typeof text !== 'string') return fail(REASON.syntax);
    return finish(evalNode(parse(text), callerHost(ctx)));
  } catch (err) {
    return failure(err);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Whole workbooks
// ---------------------------------------------------------------------------------------------------------------

function cellsOf(row) {
  if (row === null || typeof row !== 'object') return null;
  return row.cells !== null && typeof row.cells === 'object' ? row.cells : null;
}

/**
 * Workbook -> { byName, nodes }: sheets by lower-case name (Excel ignores the case of sheet names) and one node
 * per formula cell, in sheet, row, column order. Shapes that are not a sheet, a row or a cell are skipped.
 */
function openBook(spec) {
  const book = { byName: new Map(), nodes: [] };
  const sheets = spec !== null && typeof spec === 'object' && Array.isArray(spec.sheets) ? spec.sheets : [];
  for (const sheet of sheets) {
    if (sheet === null || typeof sheet !== 'object') continue;
    const rows = Array.isArray(sheet.rows) ? sheet.rows : [];
    const entry = {
      name: typeof sheet.name === 'string' ? sheet.name : '',
      rows,
      rowCount: Math.min(rows.length, MAX_ROW + 1),
      colCount: 0,              // one more than the last column that holds a cell
      formulas: [],             // [row] -> Map(column -> node)
      host: null,
    };
    const key = entry.name.toLowerCase();
    if (!book.byName.has(key)) book.byName.set(key, entry);
    for (let r = 0; r < entry.rowCount; r++) {
      const cells = cellsOf(rows[r]);
      if (cells === null) continue;
      for (const column of Object.keys(cells)) {         // whole-number keys come in ascending order
        const c = Number(column);
        if (!Number.isInteger(c) || c < 0 || c > MAX_COL || String(c) !== column) continue;
        entry.colCount = Math.max(entry.colCount, c + 1);
        const cell = cells[column];
        if (cell === null || typeof cell !== 'object' || typeof cell.f !== 'string' || cell.f === '') continue;
        const node = {
          entry, r, c, cell,
          tree: null,           // the parsed formula
          deps: [],             // the other formula cells it mentions
          self: false,          // it mentions itself
          result: undefined,    // its value or { error }, once calculated
          index: -1, low: 0, next: 0, onStack: false,     // bookkeeping of dependencyOrder
        };
        if (entry.formulas[r] === undefined) entry.formulas[r] = new Map();
        entry.formulas[r].set(c, node);
        book.nodes.push(node);
      }
    }
  }
  return book;
}

/** Value of a cell of a workbook: the result of its formula, or what the cell holds. */
function cellValue(entry, r, c) {
  const node = entry.formulas[r]?.get(c);
  if (node !== undefined) return node.result === undefined ? fail(REASON.cycle) : node.result;
  const cells = cellsOf(entry.rows[r]);
  const cell = cells === null ? null : cells[c];
  return inputValue(cell !== null && typeof cell === 'object' ? cell.v : null);
}

/** Notes which formula cells a formula mentions, taken or not (IF branches included). */
function linkDependencies(node, book) {
  const depend = (other) => {
    if (other === node) node.self = true;
    else node.deps.push(other);
  };
  const pending = [node.tree];
  while (pending.length > 0) {
    const part = pending.pop();
    if (part.t === 'bin') {
      pending.push(part.a, part.b);
    } else if (part.t === 'neg' || part.t === 'pct') {
      pending.push(part.x);
    } else if (part.t === 'call') {
      for (const arg of part.args) pending.push(arg);
    } else if (part.t === 'ref' || part.t === 'range') {
      const entry = part.sheet === null ? node.entry : book.byName.get(part.sheet.toLowerCase());
      if (entry === undefined) continue;
      if (part.t === 'ref') {
        const other = entry.formulas[part.r]?.get(part.c);
        if (other !== undefined) depend(other);
        continue;
      }
      const lastRow = Math.min(part.r2, entry.formulas.length - 1);
      for (let r = part.r1; r <= lastRow; r++) {
        const row = entry.formulas[r];
        if (row === undefined) continue;
        for (const other of row.values()) {
          if (other.c >= part.c1 && other.c <= part.c2) depend(other);
        }
      }
    }
  }
}

/**
 * Groups of formula cells in an order in which every group comes after the groups it depends on.
 * A group of more than one cell is a circle. (Tarjan's strongly connected components, with a loop instead of
 * recursion so that a chain of any length is fine.)
 */
function dependencyOrder(nodes) {
  const order = [];
  const open = [];
  let counter = 0;
  const enter = (node, path) => {
    node.index = counter;
    node.low = counter;
    counter += 1;
    node.onStack = true;
    open.push(node);
    path.push(node);
  };
  for (const root of nodes) {
    if (root.index >= 0) continue;
    const path = [];
    enter(root, path);
    while (path.length > 0) {
      const node = path[path.length - 1];
      if (node.next < node.deps.length) {
        const other = node.deps[node.next];
        node.next += 1;
        if (other.index < 0) enter(other, path);
        else if (other.onStack) node.low = Math.min(node.low, other.index);
        continue;
      }
      path.pop();
      if (path.length > 0) {
        const parent = path[path.length - 1];
        parent.low = Math.min(parent.low, node.low);
      }
      if (node.low !== node.index) continue;
      const group = [];
      let member;
      do {
        member = open.pop();
        member.onStack = false;
        group.push(member);
      } while (member !== node);
      order.push(group);
    }
  }
  return order;
}

function evaluateNode(node, book) {
  const entry = node.entry;
  if (entry.host === null) {
    entry.host = {
      open: (name) => (name === null ? entry : book.byName.get(name.toLowerCase()) ?? NO_SHEET),
      read: cellValue,
      formula: (sheet, r, c) => sheet.formulas[r]?.get(c)?.cell.f ?? null,
      // A range may name a million rows; only the rows and columns that hold cells are worth a visit.
      clip: (sheet, range) => ({
        r2: Math.min(range.r2, sheet.rowCount - 1),
        c2: Math.min(range.c2, sheet.colCount - 1),
      }),
    };
  }
  try {
    return finish(evalNode(node.tree, entry.host));
  } catch (err) {
    return failure(err);
  }
}

/** Calculates every formula cell from the cells without a formula; returns the nodes with their `result`. */
function calculate(spec) {
  const book = openBook(spec);
  for (const node of book.nodes) {
    try {
      node.tree = parse(node.cell.f);
      linkDependencies(node, book);
    } catch (err) {
      node.result = failure(err);
    }
  }
  for (const group of dependencyOrder(book.nodes)) {
    const circular = group.length > 1 || group[0].self;
    for (const node of group) {
      if (node.result !== undefined) continue;        // could not be read
      node.result = circular ? fail(REASON.cycle) : evaluateNode(node, book);
    }
  }
  return book.nodes;
}

/**
 * Recalculates every formula cell of a workbook from the cells that hold no formula. Cached values of formula
 * cells are not used.
 *
 * @param {{ sheets: Array<{ name: string,
 *   rows: Array<{ cells: Object<number, { v: *, f: (string|null) }> }|undefined> }> }} spec
 *   Plain data: `rows` is indexed by 0-based row (entries may be missing), `cells` is keyed by 0-based column,
 *   `f` is the formula text without "=" (null or '' for none) and `v` the value (number, text, true / false or null).
 * @returns {{ values: Map<string, number|string|boolean>, errors: Array<{ sheet: string, ref: string, error: string }> }}
 *   `values` holds the result of every formula cell that could be calculated, keyed '시트!A1', in sheet, row,
 *   column order. `errors` lists the others with the reason (see evalFormula). Cells on a circle of references
 *   and the cells that use them are errors; a cell counts as using every cell its formula mentions.
 */
export function recalcWorkbook(spec) {
  const values = new Map();
  const errors = [];
  for (const node of calculate(spec)) {
    const ref = cellRef(node.r, node.c);
    if (isErr(node.result)) errors.push({ sheet: node.entry.name, ref, error: node.result.error });
    else values.set(`${node.entry.name}!${ref}`, node.result);
  }
  return { values, errors };
}

/**
 * Compares the cached value of every formula cell with the recalculated one.
 *
 * @param {Object} spec A workbook in the shape recalcWorkbook reads.
 * @returns {Array<{ sheet: string, ref: string, cached: *, recalculated: (number|string|boolean) }>}
 *   The cells that differ, in sheet, row, column order; empty when the workbook is consistent. Numbers are
 *   equal within 1e-6, everything else must be identical. A formula cell without a cached value is listed
 *   (cached: null), and so is a formula that ends in an error (recalculated: the error text).
 */
export function verifyWorkbook(spec) {
  const differences = [];
  for (const node of calculate(spec)) {
    const cached = node.cell.v ?? null;
    const value = node.result;
    const same = typeof cached === 'number' && typeof value === 'number'
      ? Math.abs(cached - value) <= TOLERANCE
      : cached === value;
    if (same) continue;
    differences.push({
      sheet: node.entry.name,
      ref: cellRef(node.r, node.c),
      cached,
      recalculated: isErr(value) ? value.error : value,
    });
  }
  return differences;
}
