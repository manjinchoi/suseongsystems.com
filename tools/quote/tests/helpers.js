// Sample data for the unit tests. Everything here is invented: company, customer, items, prices and rates.
// Both functions build new objects on every call, so a test may change what it gets without touching any other test.
import { FORMAT, VERSION, SETTINGS_FORMAT, newItemRow, newMdRow } from '../../../quote/js/core/model.js';

const NOTE_MD = '▷ 인건비는 M/D(투입 인원 × 작업 일수) 기준이며 단가는 {M/D단가}원/일입니다.';
const NOTE_VAT = '▷ 부가가치세 별도';

// The same list as UNIT_DEFAULTS in quote/js/core/labels.js (model.test.js keeps the two equal).
const UNITS = ['식', 'SET', 'EA', 'M/D', '대', '개', '조', 'M', 'm²', 'kg', 'ton', 'Lot', '회', '면', '본', '매'];

/**
 * Settings a quote can be made from: mark-ups 3 % and 7 %, total rounded to 1,000,000 won,
 * detail sheet in 천원, one M/D rate "기본" of 300,000 won.
 * @returns {object} Settings (already in the form normaliseSettings() returns)
 */
export function sampleSettings() {
  return {
    format: SETTINGS_FORMAT,
    version: 1,
    company: { name: '주식회사 예시기계', ceo: '홍길동', address: '가상시 예시구 시험로 1', tel: '000-0000-0000', fax: '' },
    rates: { mgmt: 3, profit: 7, safety: null },
    adjust: { mode: 'round', unit: 1000000 },
    detailUnit: 1000,
    tailRows: false,
    defaults: { validity: '30일', payment: '', delivery: '', place: '', notes: [NOTE_MD, NOTE_VAT] },
    mdRates: [{ name: '기본', price: 300000 }],
    units: [...UNITS],
    thresholds: { ok: 78, floor: 88, max: 100 },
    internalTerms: ['원가', '마진'],
    partnerNames: ['협력테스트'],
    approver: '확정자',
  };
}

/**
 * The reference quote "Q1" (a draft, R0, never saved), in the form normaliseQuote() returns.
 *
 * | group (id)                   | row (id)                               | qty | unit | price (won) | amount (천원) |
 * | ---------------------------- | -------------------------------------- | --- | ---- | ----------- | ------------- |
 * | 1 설계 (g1, spec M/D 기준)    | md 기구 설계 2인 5일 (r1)               | 10  | M/D  | 300,000     | 3,000         |
 * |                              | md 제어 설계 1인 6일 (r2)               | 6   | M/D  | 300,000     | 1,800         |
 * | 2 제작 (g2, 컨베이어 L=18m)   | item 분리·이동, L=18m (r3)              | 1   | 식   | 6,400,000   | 6,400         |
 * |                              | item 구동부 재조립, 3.7kW 모터 (r4)     | 3   | SET  | 1,150,000   | 3,450         |
 * |                              | item 지지 프레임 보강, SS400 □100 (r5)  | 4   | EA   | 780,000     | 3,120         |
 *
 * Totals: direct 17,770,000; 관리비 3 % 533,100; 기업이윤 7 % 1,243,900; sum 19,547,000;
 * total 20,000,000 (rounded up by 453,000).
 * The rows are what the program makes when they are typed in: the M/D rows carry the settings rate
 * (basis 'confirmed'), the item rows are basis 'estimated'; no cost, source or reference data.
 * @returns {object} Quote
 */
export function sampleQuote() {
  const mdRate = sampleSettings().mdRates[0];
  return {
    format: FORMAT,
    version: VERSION,
    id: 'q1',
    meta: {
      createdAt: '2026-12-03T00:30:00.000Z', createdBy: '작성자', savedAt: null, savedBy: null, status: 'draft', rev: 0,
    },
    header: {
      customer: '테스트산업(주)',
      attention: '홍길동 책임 (생산기술팀)',
      project: '조립라인 컨베이어 이설 공사',
      delivery: '발주 후 8주',
      place: '귀사 공장',
      payment: '계약금 30%, 잔금 70%',
      validity: '30일',
      date: '2026-12-03',
    },
    pricing: {
      mgmtRate: 3,
      profitRate: 7,
      safetyRate: null,
      adjust: { mode: 'round', unit: 1000000, manualTotal: null, label: '조정' },
      detailUnit: 1000,
      tailRows: false,
    },
    groups: [
      {
        id: 'g1',
        name: '설계',
        spec: 'M/D 기준',
        remark: '',
        lump: false,
        rows: [
          newMdRow({ mdRate, init: { id: 'r1', name: '기구 설계', people: 2, daysMilli: 5000 } }),
          newMdRow({ mdRate, init: { id: 'r2', name: '제어 설계', people: 1, daysMilli: 6000 } }),
        ],
      },
      {
        id: 'g2',
        name: '제작',
        spec: '컨베이어 L=18m',
        remark: '',
        lump: false,
        rows: [
          newItemRow({ id: 'r3', name: '분리·이동', spec: 'L=18m', qtyMilli: 1000, unit: '식', price: 6400000 }),
          newItemRow({ id: 'r4', name: '구동부 재조립', spec: '3.7kW 모터', qtyMilli: 3000, unit: 'SET', price: 1150000 }),
          newItemRow({ id: 'r5', name: '지지 프레임 보강', spec: 'SS400 □100', qtyMilli: 4000, unit: 'EA', price: 780000 }),
        ],
      },
    ],
    notes: [NOTE_MD, NOTE_VAT],
    risks: [],
    acks: {},
    manualChecks: { drawingQty: null, printCheck: null },
    revisions: [],
    importInfo: null,
  };
}
