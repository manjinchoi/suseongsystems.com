// Korean labels shared by the screens, the checks and the internal workbook.
export const LABELS = Object.freeze({
  status: Object.freeze({ draft: '작성중', review: '검토요청', final: '확정', imported: '가져옴' }),
  basis: Object.freeze({ confirmed: '확인', estimated: '추정', assumed: '가정' }),
  refKind: Object.freeze({ actual: '실구매·실견적', vendor: '대리점·외주 견적', public: '공개 가격', own: '자체 추정' }),
  costParts: Object.freeze({
    material: '소재', machining: '가공', purchased: '구매품', assembly: '조립검사', outsourced: '외주', expense: '경비',
  }),
  riskKind: Object.freeze({ billable: '고객 청구 가능', ours: '당사 부담' }),
  adjustMode: Object.freeze({ round: '반올림', floor: '절사', ceil: '올림', none: '조정 없음', manual: '직접 입력' }),
  adjustUnit: Object.freeze({ 1000: '천원', 10000: '만원', 100000: '십만원', 1000000: '백만원' }),
  header: Object.freeze({
    customer: '수신', attention: '참고', project: '공사명', delivery: '납기', place: '인도장소',
    payment: '대금지불조건', validity: '유효기간', date: '견적일',
  }),
  // Cost-ratio verdicts (core/calc.js: costVerdict).
  verdict: Object.freeze({
    none: '미입력', over: '원가 이하', tight: '여유 없음', ok: '적정', watch: '주의', unrated: '기준 없음',
  }),
  tab: Object.freeze({ header: '기본정보', items: '내역', cost: '원가·마진', checks: '점검', output: '미리보기·출력' }),
});

export const HEADER_FIELDS = Object.freeze([
  'customer', 'attention', 'project', 'delivery', 'place', 'payment', 'validity', 'date',
]);
export const COST_PART_KEYS = Object.freeze(['material', 'machining', 'purchased', 'assembly', 'outsourced', 'expense']);

// Units offered when the settings file lists none.
export const UNIT_DEFAULTS = Object.freeze([
  '식', 'SET', 'EA', 'M/D', '대', '개', '조', 'M', 'm²', 'kg', 'ton', 'Lot', '회', '면', '본', '매',
]);

/** The unit list to offer: the settings' own list, or the defaults when it is empty or there are no settings. */
export function unitsOf(settings) {
  const own = Array.isArray(settings?.units) ? settings.units.filter((u) => typeof u === 'string' && u.trim() !== '') : [];
  return own.length > 0 ? own : [...UNIT_DEFAULTS];
}
