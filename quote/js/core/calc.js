// Totals of a quote: row amounts, group subtotals, the two mark-ups, the adjusted total, cost and margin.
// Money is whole won and quantities are milli-units. Products and sums are worked out in whole numbers and rounded
// like Excel ROUND (half away from zero), so the figures are the ones the formulas of the issued workbook give.
import { MAX_WON, formatInt, milliToText, mulDivRound, pctToMilli, roundToUnit } from './num.js';
import { COST_PART_KEYS } from './labels.js';

const MD_UNIT = 'M/D';
const MD_PRICE_MARK = '{M/D단가}';
const BASES = ['confirmed', 'estimated', 'assumed'];
const ROUNDING_MODES = ['round', 'floor', 'ceil'];
const PRICE_CUTS = [1, 3, 5];

/**
 * @typedef {object} TotalsRow One row of a group, in the order of the quote.
 * @property {string} id
 * @property {number|null} no 1, 2, 3 ... over the item and M/D rows of the group; null for a note row
 * @property {string} kind 'item' | 'md' | 'note'
 * @property {number|null} qtyMilli Quantity in milli-units (M/D row: people x days); null when it is missing
 * @property {string} unit The unit as it is stored ('M/D' for an M/D row, '' for a note row)
 * @property {string} specText The specification column ('2인 5일' for an M/D row)
 * @property {number|null} priceWon
 * @property {number|null} amountUnits Amount in detail units (천원 or 원); null when quantity or price is missing
 * @property {number|null} amountWon
 * @property {boolean} needsRound Whether quantity x price can carry decimals in detail units, so that the workbook
 *   formula has to round; false for a row without amount
 * @property {number|null} costWon Quantity x unit cost; null when no cost is entered or the quantity is missing
 * @property {number|null} costPct Cost / amount in percent, one decimal; null without cost or with an amount <= 0
 */

/**
 * @typedef {object} TotalsGroup
 * @property {string} id
 * @property {number} no 1, 2, 3 ... in the order of the quote
 * @property {string} name
 * @property {number} subtotalUnits Sum of the row amounts in detail units
 * @property {number} subtotalWon
 * @property {number|null} qtySumMilli Sum of the quantities of the rows with an amount, when they all have the
 *   same unit; else null
 * @property {string|null} qtyUnit That unit (trimmed); null when the units differ or no row has an amount
 * @property {number} costWon Sum of the row costs that are entered
 * @property {number} costMissing Number of rows that have an amount but no cost
 * @property {TotalsRow[]} rows
 */

/**
 * @typedef {object} Totals
 * @property {1000|1} detailUnit Won per unit of the detail sheet
 * @property {boolean} overflow Whether a figure left the range in which it is exact: an amount beyond MAX_WON
 *   (either sign), a quantity beyond the whole numbers a double holds, or a mark-up rate too large to apply
 * @property {TotalsGroup[]} groups
 * @property {number} directWon Sum of the group subtotals
 * @property {number} safetyWon 안전관리비; 0 when the quote has no such line (safetyRate null)
 * @property {number} mgmtWon 일반관리비
 * @property {number} profitWon 기업이윤
 * @property {number} sumWon directWon + safetyWon + mgmtWon + profitWon
 * @property {number} adjustWon totalWon - sumWon
 * @property {number} subtotalWon The printed 소계: sumWon, or totalWon when the total is set by hand
 * @property {number} totalWon
 * @property {boolean} roundedUp Whether rounding (mode round or ceil) raised the total above the sum
 * @property {{enteredWon: number, missingCount: number, profitWon: number, marginPct: number|null,
 *   costPct: number|null}} cost Entered cost, rows with amount but without cost, total - cost, and both as a
 *   percentage of the total (null when the total is not above 0)
 * @property {{confirmedWon: number, estimatedWon: number, assumedWon: number, softPct: number|null}} basis
 *   Amounts by the basis of the price; softPct = (estimated + assumed) / direct (null when direct is not above 0)
 * @property {number[]} mdPrices The distinct prices of the M/D rows, ascending
 */

/** A stored number as the calculation reads it: a whole number, or null when it is missing or not usable. */
function whole(value) {
  if (!Number.isSafeInteger(value)) return null;
  return value === 0 ? 0 : value;   // never minus zero
}

/** The value when it is a list, else an empty list. */
const listOf = (value) => (Array.isArray(value) ? value : []);

/** Whether the row is a line with quantity and price (an item or M/D row) and not a note. */
const isLine = (row) => row?.kind === 'item' || row?.kind === 'md';

/** The exact sum of whole numbers. */
function sumOf(values) {
  let total = 0n;
  for (const value of values) total += BigInt(value);
  return Number(total);
}

/** part / base in percent with one decimal, half away from zero; null when a figure is missing or base <= 0. */
function percent(part, base) {
  if (!Number.isInteger(part) || !Number.isInteger(base) || base <= 0) return null;
  return mulDivRound(part, 1000, base) / 10;
}

/** Notes, while one calculation runs, whether a figure left the range in which it is exact. */
function rangeWatch() {
  const watch = {
    exceeded: false,
    /** Passes an amount in won through; it has to stay within MAX_WON either way. */
    won(value) {
      if (value !== null && Math.abs(value) > MAX_WON) watch.exceeded = true;
      return value;
    },
    /** Passes a quantity through; it has to be a whole number that a double holds exactly. */
    exact(value) {
      if (value !== null && !Number.isSafeInteger(value)) watch.exceeded = true;
      return value;
    },
  };
  return watch;
}

/**
 * Quantity of a row in milli-units.
 * @param {object} row Item, M/D or note row of a quote
 * @returns {number|null} Item row: its quantity; M/D row: people x days; null when a value is missing and for
 *   a note row
 */
export function rowQtyMilli(row) {
  if (row?.kind === 'item') return whole(row.qtyMilli);
  if (row?.kind !== 'md') return null;
  const people = whole(row.people);
  const daysMilli = whole(row.daysMilli);
  if (people === null || daysMilli === null) return null;
  const product = people * daysMilli;
  return product === 0 ? 0 : product;   // 0 x -5 would be minus zero
}

/**
 * Unit of a row as it is printed.
 * @param {object} row Item, M/D or note row of a quote
 * @returns {string} Item row: its unit as stored; M/D row: 'M/D'; note row: ''
 */
export function rowUnit(row) {
  if (row?.kind === 'item') return String(row.unit ?? '');
  return row?.kind === 'md' ? MD_UNIT : '';
}

/**
 * Text of the specification column of a row.
 * @param {object} row Item, M/D or note row of a quote
 * @returns {string} Item row: its specification; M/D row: '2인 5일' ('' until people and days are both entered);
 *   note row: ''
 */
export function rowSpecText(row) {
  if (row?.kind === 'item') return String(row.spec ?? '');
  if (row?.kind !== 'md') return '';
  const people = whole(row.people);
  const daysMilli = whole(row.daysMilli);
  return people === null || daysMilli === null ? '' : `${people}인 ${milliToText(daysMilli)}일`;
}

/** Unit cost of a row in won: the cost parts added up when there are parts, else the entered unit cost, else null. */
function unitCostOf(cost) {
  const parts = cost?.parts;
  if (parts && typeof parts === 'object') return sumOf(COST_PART_KEYS.map((key) => whole(parts[key]) ?? 0));
  return whole(cost?.unitCost);
}

/** The figures of one row. */
function rowLine(row, no, detailUnit, watch) {
  const line = isLine(row);
  const qtyMilli = watch.exact(rowQtyMilli(row));
  const priceWon = watch.won(line ? whole(row.price) : null);
  const priced = qtyMilli !== null && priceWon !== null;
  const amountUnits = priced ? mulDivRound(qtyMilli, priceWon, 1000 * detailUnit) : null;
  const amountWon = watch.won(priced ? amountUnits * detailUnit : null);
  const unitCostWon = watch.won(line ? unitCostOf(row.cost) : null);
  const costed = qtyMilli !== null && unitCostWon !== null;
  const costWon = watch.won(costed ? mulDivRound(qtyMilli, unitCostWon, 1000) : null);
  return {
    id: row?.id,
    no,
    kind: row?.kind,
    qtyMilli,
    unit: rowUnit(row),
    specText: rowSpecText(row),
    priceWon,
    amountUnits,
    amountWon,
    needsRound: priced && (qtyMilli % 1000 !== 0 || priceWon % detailUnit !== 0),
    costWon,
    costPct: percent(costWon, amountWon),
  };
}

/** The figures of one group, from the figures of its rows. */
function groupLine(group, no, rows, detailUnit, watch) {
  const priced = rows.filter((line) => line.amountUnits !== null);
  const units = new Set(priced.map((line) => line.unit.trim()));
  const oneUnit = units.size === 1;
  const subtotalUnits = sumOf(priced.map((line) => line.amountUnits));
  return {
    id: group?.id,
    no,
    name: group?.name,
    subtotalUnits,
    subtotalWon: watch.won(subtotalUnits * detailUnit),
    qtySumMilli: oneUnit ? watch.exact(sumOf(priced.map((line) => line.qtyMilli))) : null,
    qtyUnit: oneUnit ? [...units][0] : null,
    costWon: watch.won(sumOf(rows.map((line) => line.costWon ?? 0))),
    costMissing: priced.filter((line) => line.costWon === null).length,
    rows,
  };
}

/**
 * Works out every figure of a quote. The quote is not changed, and a quote in the form normaliseQuote() returns
 * never makes this throw: figures that are too large are still returned, with `overflow` set.
 * Only `pricing` and `groups` are read, so a revision snapshot can be passed as it is.
 * @param {object} quote Quote in the form normaliseQuote() returns
 * @returns {Totals}
 */
export function computeTotals(quote) {
  const pricing = quote?.pricing ?? {};
  const adjust = pricing.adjust ?? {};
  const detailUnit = pricing.detailUnit === 1 ? 1 : 1000;
  const watch = rangeWatch();
  const amountsByBasis = new Map(BASES.map((basis) => [basis, []]));
  const mdPrices = new Set();

  const groups = listOf(quote?.groups).map((group, index) => {
    let rowNo = 0;
    const rows = listOf(group?.rows).map((row) => {
      if (isLine(row)) rowNo += 1;
      const line = rowLine(row, isLine(row) ? rowNo : null, detailUnit, watch);
      if (line.amountWon !== null) amountsByBasis.get(row.basis)?.push(line.amountWon);
      if (line.kind === 'md' && line.priceWon !== null) mdPrices.add(line.priceWon);
      return line;
    });
    return groupLine(group, index + 1, rows, detailUnit, watch);
  });
  const directWon = watch.won(sumOf(groups.map((group) => group.subtotalWon)));

  // A mark-up is direct x rate / 100 in whole won; no mark-up is taken on another one. A rate that is not a finite
  // number counts as 0 (the checks report it, and a safety rate of null means the quote has no 안전관리비); so does
  // a rate too large to be applied exactly, which is also reported as overflow.
  const markup = (rate) => {
    if (!Number.isFinite(rate)) return 0;
    const thousandths = pctToMilli(rate);
    if (!Number.isSafeInteger(thousandths)) {
      watch.exceeded = true;
      return 0;
    }
    return watch.won(mulDivRound(directWon, thousandths, 100000));
  };
  const safetyWon = markup(pricing.safetyRate);
  const mgmtWon = markup(pricing.mgmtRate);
  const profitWon = markup(pricing.profitRate);
  const sumWon = watch.won(sumOf([directWon, safetyWon, mgmtWon, profitWon]));

  const rounds = ROUNDING_MODES.includes(adjust.mode) && Number.isSafeInteger(adjust.unit) && adjust.unit > 0;
  let totalWon = sumWon;
  if (rounds) totalWon = roundToUnit(sumWon, adjust.unit, adjust.mode);
  if (adjust.mode === 'manual') totalWon = whole(adjust.manualTotal) ?? sumWon;
  watch.won(totalWon);
  const adjustWon = watch.won(totalWon - sumWon);

  const enteredWon = watch.won(sumOf(groups.map((group) => group.costWon)));
  const marginWon = watch.won(totalWon - enteredWon);
  const [confirmedWon, estimatedWon, assumedWon] = BASES.map((basis) => (
    watch.won(sumOf(amountsByBasis.get(basis)))
  ));

  return {
    detailUnit,
    overflow: watch.exceeded,
    groups,
    directWon,
    safetyWon,
    mgmtWon,
    profitWon,
    sumWon,
    adjustWon,
    subtotalWon: adjust.mode === 'manual' ? totalWon : sumWon,
    totalWon,
    roundedUp: rounds && adjust.mode !== 'floor' && totalWon > sumWon,
    cost: {
      enteredWon,
      missingCount: groups.reduce((count, group) => count + group.costMissing, 0),
      profitWon: marginWon,
      marginPct: percent(marginWon, totalWon),
      costPct: percent(enteredWon, totalWon),
    },
    basis: {
      confirmedWon,
      estimatedWon,
      assumedWon,
      softPct: percent(sumOf([estimatedWon, assumedWon]), directWon),
    },
    mdPrices: [...mdPrices].sort((a, b) => a - b),
  };
}

/**
 * What a negotiated total would mean: the adjustment against the calculated sum, and profit, margin and cost ratio
 * against the entered cost.
 * @param {Totals} totals Result of computeTotals()
 * @param {number} targetTotalWon The total under discussion, in won
 * @returns {{adjustWon: number, profitWon: number, marginPct: number|null, costPct: number|null}} The percentages
 *   have one decimal and are null when the target is not above 0
 */
export function nego(totals, targetTotalWon) {
  const { enteredWon } = totals.cost;
  const profitWon = targetTotalWon - enteredWon;
  return {
    adjustWon: targetTotalWon - totals.sumWon,
    profitWon,
    marginPct: percent(profitWon, targetTotalWon),
    costPct: percent(enteredWon, targetTotalWon),
  };
}

/**
 * Totals that could be offered instead of the calculated one: the current total, the sum cut down to a whole
 * 1,000,000 and 100,000 won, and the sum lowered by 1, 3 and 5 percent (rounded to 10,000 won).
 * A candidate that repeats an earlier one or is not above 0 is left out.
 * @param {object} quote The quote the totals belong to (not read at present)
 * @param {Totals} totals Result of computeTotals()
 * @returns {{label: string, totalWon: number, profitWon: number, marginPct: number|null}[]} Profit and margin
 *   are against the entered cost
 */
export function alternatives(quote, totals) {
  const { sumWon } = totals;
  const { enteredWon } = totals.cost;
  const candidates = [
    ['현재 합계', totals.totalWon],
    ['백만원 절사', roundToUnit(sumWon, 1000000, 'floor')],
    ['십만원 절사', roundToUnit(sumWon, 100000, 'floor')],
    // sum x (100 - cut) / 100, rounded to 10,000 won in one step from the exact figure
    ...PRICE_CUTS.map((cut) => [`${cut}% 인하`, mulDivRound(sumWon, 100 - cut, 1000000) * 10000]),
  ];
  const seen = new Set();
  const list = [];
  for (const [label, totalWon] of candidates) {
    if (totalWon > 0 && !seen.has(totalWon)) {
      seen.add(totalWon);
      const profitWon = totalWon - enteredWon;
      list.push({ label, totalWon, profitWon, marginPct: percent(profitWon, totalWon) });
    }
  }
  return list;
}

/**
 * The notes of a quote as they are printed: the placeholder {M/D단가} becomes the M/D price when the quote has
 * exactly one M/D price.
 * @param {object} quote Quote; only `notes` is read
 * @param {Totals} totals Result of computeTotals()
 * @returns {{lines: string[], placeholder: 'none'|'filled'|'multi'|'no-md'}} `lines` is a new list. placeholder:
 *   'none' no note has the placeholder; 'filled' it was replaced; 'multi' the M/D rows have several prices;
 *   'no-md' there is no M/D price (in the last two cases the text keeps the placeholder)
 */
export function resolveNotes(quote, totals) {
  const lines = listOf(quote?.notes).map((line) => String(line ?? ''));
  if (!lines.some((line) => line.includes(MD_PRICE_MARK))) return { lines, placeholder: 'none' };
  const prices = totals.mdPrices;
  if (prices.length !== 1) return { lines, placeholder: prices.length === 0 ? 'no-md' : 'multi' };
  const price = formatInt(prices[0]);
  return { lines: lines.map((line) => line.split(MD_PRICE_MARK).join(price)), placeholder: 'filled' };
}

/**
 * Rates a cost ratio against the thresholds of the settings (the labels are LABELS.verdict in core/labels.js).
 * @param {number|null} costPct Cost / amount in percent
 * @param {{ok?: number|null, floor?: number|null, max?: number|null}|null} [thresholds]
 * @returns {'none'|'over'|'tight'|'ok'|'watch'|'unrated'} 'none' no ratio; 'over' above max (100 when max is
 *   not set); 'tight' at or above floor; 'ok' at or below ok; 'watch' between ok and floor; 'unrated' there is no
 *   threshold to rate it by
 */
export function costVerdict(costPct, thresholds) {
  if (costPct == null || Number.isNaN(costPct)) return 'none';
  if (costPct > (thresholds?.max ?? 100)) return 'over';
  if (thresholds?.floor != null && costPct >= thresholds.floor) return 'tight';
  if (thresholds?.ok != null && costPct <= thresholds.ok) return 'ok';
  if (thresholds?.ok != null) return 'watch';
  return 'unrated';
}
