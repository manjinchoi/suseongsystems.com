// App-wide constants. Company facts here are the ones the public home page already shows;
// rates, prices and thresholds are never defaults in code — they come from 설정.json in the work folder.
export { LABELS, HEADER_FIELDS, COST_PART_KEYS } from './core/labels.js';

export const APP_VERSION = '0.1.0';

export const COMPANY_PUBLIC = Object.freeze({
  name: '주식회사 수성시스템스',
  ceo: '강욱환',
  address: '대구광역시 달서구 호림동 3-9',
  tel: '010-6268-7881',
  fax: '',
});

export const LOGO_URL = '/logo.png';
export const LOGO_SIZE = Object.freeze({ w: 1200, h: 118 });

export const UNIT_DEFAULTS = Object.freeze([
  '식', 'SET', 'EA', 'M/D', '대', '개', '조', 'M', 'm²', 'kg', 'ton', 'Lot', '회', '면', '본', '매',
]);

export const FOLDER_NAME_HINT = '견적프로그램';
export const WORK_DIR = '견적작업';
export const SETTINGS_FILE = '설정.json';
export const CATALOG_FILE = '품목단가표.xlsx';
export const CATALOG_BACKUP_FILE = '품목단가표_이전.xlsx';
