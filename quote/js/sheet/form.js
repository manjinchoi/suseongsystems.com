// The company's standard quotation form: column widths, row heights, colours, the widths text is fitted into and
// every fixed text of the cover sheet (견적갑) and the detail sheet (내역서). sheet/build-quote.js lays a quote out
// with these values; the importer recognises the form by the same labels, so every label is its own constant and
// keeps the exact spacing of the form.
//
// Positions are 0-based (row 0 = row 1 of the sheet, column 0 = column A). Widths are CSS pixels, heights points.

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

/**
 * The cover sheet 견적갑.
 * fit.*: base size `size` and smallest size `min` (pt) of a text that should stay on one line in `avail` px;
 * a text that does not fit even at `min` wraps at `min` and its row grows. `project` wraps from the start and is
 * made smaller (down to `min`) while it needs more than `maxLines` lines. note/revision rows always wrap.
 */
export const COVER = deepFreeze({
  sheet: '견적갑',
  cols: [22, 50, 140, 124, 38, 38, 104, 117, 76], // A..I
  // rows 1 to 15: margin row, title, draft mark, date, customer, attention, project, four condition lines,
  // total sentence, spacer, two table-header rows
  headRows: [15, 45, 22.5, 14.25, 26.25, 21, 24, 21, 21, 21, 21, 19.5, 7.5, 15, 15],
  first: 15, // first item row (row 16)
  minAreaRows: 11, // item rows on the form even when the quote has fewer groups
  minNoteRows: 5,
  height: { item: 19.5, subtotal: 25.5, total: 28.5, line: 18 }, // line: per text line of a note or revision row
  fill: { head: '99CC00', subtotal: '00FFFF', total: 'FF9900' },
  red: 'FF0000',
  fit: {
    customer: { size: 13, min: 9, avail: 346 },
    attention: { size: 11, min: 8, avail: 346 },
    project: { size: 11, min: 9, avail: 334, maxLines: 2 },
    line: { size: 11, min: 8, avail: 384 }, // 納期, 引渡場所, 代金支拂方法, 見積有效期間
    ceo: { size: 12, min: 8, avail: 70 },
    company: { size: 11, min: 8, avail: 291 }, // address, TEL, FAX
    name: { size: 10, min: 8, avail: 134 }, // group name; also the label of a manual adjustment
    spec: { size: 10, min: 8, avail: 118 },
    remark: { size: 10, min: 7, avail: 70 },
    note: { size: 11, avail: 491 },
    revision: { size: 10, avail: 491 },
  },
  logo: { r: 4, c: 5, dx: 4, dy: 8, w: 200 }, // F5; drawn 200 px wide (2026-12 logo, ~37 px tall), height from the picture's aspect ratio
  seal: { r: 5, c: 8, dx: 10, dy: 2, box: 56 }, // I6; fitted into a 56 x 56 px box and centred in it
  margins: { l: 0.7, r: 0.7, t: 0.75, b: 0.75 }, // inches
});

/** The detail sheet 내역서. fit.* as in COVER; name and note always wrap. */
export const DETAIL = deepFreeze({
  sheet: '내역서',
  cols: [46, 262, 112, 62, 85, 140, 128], // A..G
  height: {
    title: 30, head: 24.75, group: 21, item: 18, note: 18, subtotal: 21, total: 22.5, tail: 21, grand: 22.5,
  },
  fill: { head: 'CCFFCC', sum: 'FFFF00', grand: 'FFCC00' },
  fit: {
    group: { size: 10, min: 8, avail: 256 },
    name: { size: 10, avail: 256 },
    spec: { size: 10, min: 7, avail: 106 },
    remark: { size: 10, min: 7, avail: 122 },
    note: { size: 10, avail: 823 },
  },
  titleRows: [0, 1],
  freezeRows: 2,
  margins: { l: 0.394, r: 0.394, t: 0.394, b: 0.394 }, // inches
});

/**
 * Every fixed text of the form. Labels followed by a value end with the separator the value follows
 * (`'參    考 : ' + attention`); the customer line is `customer + cover.customerTail`.
 */
export const LABEL = deepFreeze({
  cover: {
    title: '見     積     書',
    draft: '초 안',
    era: '西   紀',
    customerTail: '  貴中',
    attention: '參    考 : ',
    project: '工事名 :',
    delivery: '納      期 : ',
    place: '引渡場所 : ',
    payment: '代金支拂方法 : ',
    validity: '見積有效期間 : ',
    ceo: '대표이사',
    tel: 'T E L : ',
    fax: 'F A X : ',
    sentenceHead: '合計金額 : ',
    sentenceTail: '원정(VAT별도)',
    no: 'NO',
    item: '品         目',
    itemEn: 'ITEM',
    spec: '規         格',
    specEn: 'DESCRIPTION SIZE',
    qty: '數 量',
    qtyEn: "Q'TY",
    price: '單   價',
    priceEn: 'PRICE',
    amount: '金        額',
    amountEn: 'AMOUNT',
    remark: '備     考',
    remarkEn: 'REMARK',
    lumpUnit: '식',
    safety: '안전관리비',
    mgmt: '관리비',
    profit: '기업이윤',
    percent: '%',
    adjust: '조정',
    subtotal: '소  계',
    total: '合      計      金      額',
    notes: '特  記  事  項',
    revisions: '改  訂  履  歷',
  },
  detail: {
    title: '내   역   서',
    draftTail: ' (초안)',
    no: 'NO',
    name: '품      명',
    spec: '사양',
    qty: '수량',
    priceThousand: '단 가 (천 원)',
    amountThousand: '금   액 (천  원)',
    priceWon: '단 가 (원)',
    amountWon: '금   액 (원)',
    remark: '비  고',
    subtotalTail: '. 소계', // '1. 소계'
    total: '총 소  계',
    safety: '안전관리비', // '안전관리비 (3%)'
    mgmt: '관리비', // '관리비 (3%)'
    profit: '기업이윤', // '기업이윤 (7%)'
    adjust: '조정',
    sum: '합계',
    grand: 'GRAND TOTAL',
  },
});
