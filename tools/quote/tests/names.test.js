import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { safeFilePart, workFileName, outputBaseName } from '../../../quote/js/core/names.js';
import { sampleQuote } from './helpers.js';

const FORBIDDEN = /[\\/:*?"<>|]/;
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/;
const RESERVED = /^(con|prn|aux|nul|com[0-9\u00B9\u00B2\u00B3]|lpt[0-9\u00B9\u00B2\u00B3])(\..*)?$/i;

/** Q1 with other header texts / status / revision. */
function q1({ customer, project, date, status, rev } = {}) {
  const q = sampleQuote();
  if (customer !== undefined) q.header.customer = customer;
  if (project !== undefined) q.header.project = project;
  if (date !== undefined) q.header.date = date;
  if (status !== undefined) q.meta.status = status;
  if (rev !== undefined) q.meta.rev = rev;
  return q;
}

const codePoints = (text) => Array.from(text).length;

/** A small repeatable random source (mulberry32): whole numbers 0 .. 2^32 - 1. */
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}

/** What every name this module makes must satisfy, whatever went in. */
function assertSafeName(name, label) {
  assert.equal(typeof name, 'string', label);
  assert.ok(name.length > 0, `${label}: not empty`);
  assert.doesNotMatch(name, FORBIDDEN, `${label}: no character Windows refuses`);
  assert.doesNotMatch(name, CONTROL, `${label}: no control character`);
  assert.doesNotMatch(name, /[. ]$/, `${label}: no dot or space at the end`);
  assert.doesNotMatch(name, /^\s/, `${label}: no space at the start`);
  assert.doesNotMatch(name, / {2}/, `${label}: no run of spaces`);
  assert.equal(name, name.normalize('NFC'), `${label}: NFC`);
  assert.equal(name.isWellFormed(), true, `${label}: no lone surrogate`);
}

// ---------------------------------------------------------------------------------------------------------------------
// safeFilePart

test('safeFilePart: the examples of the plan', () => {
  assert.equal(safeFilePart('a/b:c*?"<>|. '), 'abc');
  assert.equal(safeFilePart(''), '미정');
  assert.equal(safeFilePart('CON'), 'CON_');
});

test('safeFilePart removes every character a Windows file name cannot hold', () => {
  for (const ch of ['\\', '/', ':', '*', '?', '"', '<', '>', '|']) {
    assert.equal(safeFilePart(`가${ch}나`), '가나', `character ${ch}`);
    assert.equal(safeFilePart(`${ch}${ch}`), '미정', `only ${ch}`);
  }
  assert.equal(safeFilePart('C:\\견적\\2026/12'), 'C견적202612');
  assert.equal(safeFilePart('..\\..\\secret'), '....secret');
  assert.equal(safeFilePart('테스트산업(주)'), '테스트산업(주)');
  assert.equal(safeFilePart('A&B #1 [개조] 100% (재견적), ~최종~'), 'A&B #1 [개조] 100% (재견적), ~최종~');
});

test('safeFilePart removes control characters and turns line breaks and tabs into one space', () => {
  assert.equal(safeFilePart('a\u0000b\u0001c\u001Fd\u007Fe\u0085f\u009Fg'), 'abcdefg');
  assert.equal(safeFilePart('조립\t라인\r\n이설\n공사'), '조립 라인 이설 공사');
  assert.equal(safeFilePart('\u0000\u0007'), '미정');
});

test('safeFilePart collapses whitespace, trims, and strips dots and spaces at the end', () => {
  assert.equal(safeFilePart('  가   나  '), '가 나');
  assert.equal(safeFilePart('가\u00A0\u3000 나'), '가 나');
  assert.equal(safeFilePart('공사...'), '공사');
  assert.equal(safeFilePart('공사. . .'), '공사');
  assert.equal(safeFilePart('공사 .'), '공사');
  assert.equal(safeFilePart('...'), '미정');
  assert.equal(safeFilePart(' . . '), '미정');
  assert.equal(safeFilePart('v1.2 개정'), 'v1.2 개정');
  assert.equal(safeFilePart('.NET 솔루션'), '.NET 솔루션');
});

test('safeFilePart cuts to maxLen code points and cleans the new end', () => {
  assert.equal(safeFilePart('가'.repeat(50)), '가'.repeat(40));
  assert.equal(safeFilePart('가'.repeat(40)), '가'.repeat(40));
  assert.equal(safeFilePart('가나다라마', 3), '가나다');
  assert.equal(safeFilePart('ab .cd', 4), 'ab');
  assert.equal(safeFilePart('ab  cd', 3), 'ab');
  // a length that is not a positive whole number means the default (40)
  assert.equal(safeFilePart('가나다', 0), '가나다');
  assert.equal(safeFilePart('가'.repeat(50), -5), '가'.repeat(40));
  assert.equal(safeFilePart('가'.repeat(50), 2.5), '가'.repeat(40));
  assert.equal(safeFilePart('가'.repeat(50), '7'), '가'.repeat(40));
});

test('safeFilePart keeps emoji whole', () => {
  assert.equal(safeFilePart('🏭 공장 이설'), '🏭 공장 이설');
  const cut = safeFilePart('😀'.repeat(45));
  assert.equal(cut, '😀'.repeat(40));
  assert.equal(codePoints(cut), 40);
  assert.equal(cut.isWellFormed(), true);
  // a family (7 code points joined by U+200D) is kept whole or dropped whole, never left half
  const family = '👨\u200D👩\u200D👧\u200D👦';
  assert.equal(safeFilePart(`ab${family}`, 9), `ab${family}`);
  assert.equal(safeFilePart(`ab${family}`, 4), 'ab');
  assert.doesNotMatch(safeFilePart(family, 3), /\u200D$/);
  assert.ok(codePoints(safeFilePart(family, 3)) <= 3);
  // flags are two regional indicators
  assert.equal(safeFilePart('🇰🇷🇰🇷', 3), '🇰🇷');
  // a letter with a combining mark that has no composed form stays together
  assert.equal(safeFilePart('ab\u0303cd', 2), 'a');
  assert.equal(safeFilePart('ab\u0303cd', 3), 'ab\u0303');
});

test('safeFilePart without Intl.Segmenter cuts between code points and leaves no dangling joiner', async () => {
  const original = Intl.Segmenter;
  Intl.Segmenter = undefined;
  try {
    // a second copy of the module, so that it looks for the segmenter again
    const fresh = await import('../../../quote/js/core/names.js?without-segmenter');
    const family = '👨\u200D👩\u200D👧\u200D👦';
    assert.equal(fresh.safeFilePart('😀'.repeat(45)), '😀'.repeat(40));
    assert.equal(fresh.safeFilePart(`ab${family}`, 4), 'ab👨');
    assert.equal(fresh.safeFilePart(`ab${family}`, 5), 'ab👨\u200D👩');
    assert.equal(fresh.safeFilePart(`ab${family}`, 9), `ab${family}`);
    assert.equal(fresh.safeFilePart('가나다라마', 3), '가나다');
    assert.equal(fresh.safeFilePart('a/b:c*?"<>|. '), 'abc');
    assert.equal(fresh.safeFilePart('😀'.repeat(45)).isWellFormed(), true);
  } finally {
    Intl.Segmenter = original;
  }
  assert.equal(typeof Intl.Segmenter, 'function');
});

test('safeFilePart writes Hangul and accents in composed form (NFC)', () => {
  assert.equal(safeFilePart('\u1112\u1161\u11AB\u1100\u1173\u11AF'), '한글');
  assert.equal(safeFilePart('cafe\u0301'), 'caf\u00E9');
  assert.equal(codePoints(safeFilePart('\u1112\u1161\u11AB'.repeat(50))), 40);
});

test('safeFilePart drops lone surrogates and invisible direction marks', () => {
  assert.equal(safeFilePart('a\uD800b'), 'ab');
  assert.equal(safeFilePart('a\uDC00'), 'a');
  assert.equal(safeFilePart('\uD83D'), '미정');
  assert.equal(safeFilePart('견적\u202Exslx.exe'), '견적xslx.exe');
  assert.equal(safeFilePart('가\u200B나\uFEFF다\u2066라\u2069'), '가나다라');
});

test('safeFilePart marks the device names Windows reserves', () => {
  for (const name of ['CON', 'PRN', 'AUX', 'NUL', 'COM1', 'COM9', 'LPT1', 'LPT9', 'COM0', 'LPT0', 'COM\u00B9', 'LPT\u00B3']) {
    assert.equal(safeFilePart(name), `${name}_`, name);
    assert.equal(safeFilePart(name.toLowerCase()), `${name.toLowerCase()}_`, name.toLowerCase());
  }
  assert.equal(safeFilePart('Lpt3'), 'Lpt3_');
  assert.equal(safeFilePart(' con '), 'con_');
  assert.equal(safeFilePart('CON.'), 'CON_');
  assert.equal(safeFilePart('C:O*N'), 'CON_');
  assert.equal(safeFilePart('NUL.txt'), 'NUL_.txt');
  assert.equal(safeFilePart('aux.견적.v2'), 'aux_.견적.v2');
  assert.equal(safeFilePart('CONTROL', 3), 'CON_');
  // names that only look similar are left alone
  for (const name of ['COM10', 'LPT', 'CONSOLE', 'NULL', 'AUX1', 'ACON', 'CON 1', 'COM', 'COM1x']) {
    assert.equal(safeFilePart(name), name, name);
  }
});

test('safeFilePart accepts anything without throwing', () => {
  assert.equal(safeFilePart(null), '미정');
  assert.equal(safeFilePart(undefined), '미정');
  assert.equal(safeFilePart(123), '123');
  assert.equal(safeFilePart(true), 'true');
  assert.equal(safeFilePart({}), '미정');
  assert.equal(safeFilePart(['a']), '미정');
  assert.equal(safeFilePart(Symbol('x')), '미정');
  assert.equal(safeFilePart('=SUM(A1)'), '=SUM(A1)');
  assert.equal(safeFilePart('+82-10'), '+82-10');
  assert.equal(safeFilePart('@home'), '@home');
});

test('safeFilePart: whatever goes in, the part is a usable piece of a file name', () => {
  const pieces = ['가', 'a', ' ', '.', '/', '\\', ':', '*', '?', '"', '<', '>', '|', '\t', '\n', '\u0000', '\u200D', '😀',
    '\uD800', '\u0301', 'CON', 'nul', '~', '_', '(주)', '\u202E', '\u3000', '\u1112\u1161\u11AB'];
  const next = prng(20261203);
  for (let i = 0; i < 2000; i += 1) {
    let text = '';
    const n = next() % 12;
    for (let k = 0; k < n; k += 1) text += pieces[next() % pieces.length];
    const maxLen = 1 + (next() % 10);
    const part = safeFilePart(text, maxLen);
    assertSafeName(part, JSON.stringify(text));
    assert.doesNotMatch(part, RESERVED, JSON.stringify(text));
    assert.ok(codePoints(part) <= Math.max(maxLen, 2) + 1, `${JSON.stringify(text)} -> ${JSON.stringify(part)}`);
    assert.equal(safeFilePart(part, 40), part, `stable: ${JSON.stringify(text)} -> ${JSON.stringify(part)}`);
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// workFileName

test('workFileName: <거래처>_<공사명>.json', () => {
  assert.equal(workFileName(sampleQuote()), '테스트산업(주)_조립라인 컨베이어 이설 공사.json');
  assert.equal(workFileName(q1({ customer: '샘플모터스(주)', project: '팔레트 리프터 개조' })), '샘플모터스(주)_팔레트 리프터 개조.json');
});

test('workFileName does not depend on date, status or revision', () => {
  assert.equal(
    workFileName(q1({ date: '', status: 'final', rev: 3 })),
    '테스트산업(주)_조립라인 컨베이어 이설 공사.json',
  );
});

test('workFileName cuts the customer to 30 and the project to 40 code points', () => {
  const name = workFileName(q1({ customer: '가'.repeat(31), project: '나'.repeat(60) }));
  assert.equal(name, `${'가'.repeat(30)}_${'나'.repeat(40)}.json`);
  assert.equal(workFileName(q1({ customer: '😀'.repeat(31), project: '🏭'.repeat(41) })), `${'😀'.repeat(30)}_${'🏭'.repeat(40)}.json`);
});

test('workFileName uses 미정 for empty texts', () => {
  assert.equal(workFileName(q1({ customer: '', project: '' })), '미정_미정.json');
  assert.equal(workFileName(q1({ customer: '   ', project: '...' })), '미정_미정.json');
  assert.equal(workFileName(q1({ customer: '///', project: '가' })), '미정_가.json');
});

test('workFileName survives hostile texts', () => {
  assert.equal(workFileName(q1({ customer: 'A/B\\C', project: 'x:y?*"<>|z' })), 'ABC_xyz.json');
  assert.equal(workFileName(q1({ customer: '..\\..\\설정', project: '덮어쓰기' })), '설정_덮어쓰기.json');
  assert.equal(workFileName(q1({ customer: 'CON', project: 'NUL' })), 'CON__NUL_.json');
  assert.equal(workFileName(q1({ customer: '거래처\n둘째 줄', project: '공사\t명.' })), '거래처 둘째 줄_공사 명.json');
  assert.equal(workFileName(q1({ customer: '=cmd|\' /C calc\'!A0', project: '+1' })), '=cmd\' C calc\'!A0_+1.json');
});

test('workFileName never starts with a dot or a tilde (such files are hidden from the quote list)', () => {
  assert.equal(workFileName(q1({ customer: '.NET 솔루션', project: '공사' })), 'NET 솔루션_공사.json');
  assert.equal(workFileName(q1({ customer: '~$임시', project: '공사' })), '$임시_공사.json');
  assert.equal(workFileName(q1({ customer: '.~. ~', project: '공사' })), '미정_공사.json');
  assert.equal(workFileName(q1({ customer: '. .가', project: '.공사' })), '가_.공사.json');
});

test('workFileName accepts a quote without header texts', () => {
  assert.equal(workFileName({ header: {} }), '미정_미정.json');
  assert.equal(workFileName({}), '미정_미정.json');
  assert.equal(workFileName(null), '미정_미정.json');
  assert.equal(workFileName({ header: { customer: 7, project: ['x'] } }), '7_미정.json');
});

// ---------------------------------------------------------------------------------------------------------------------
// outputBaseName

test('outputBaseName: 견적서_<거래처>_<공사명>_<YYMMDD>_R<rev>, with _초안 until the quote is final', () => {
  assert.equal(outputBaseName(sampleQuote()), '견적서_테스트산업(주)_조립라인 컨베이어 이설 공사_261203_R0_초안');
  assert.equal(outputBaseName(sampleQuote(), {}), '견적서_테스트산업(주)_조립라인 컨베이어 이설 공사_261203_R0_초안');
  assert.equal(outputBaseName(sampleQuote(), { internal: false }), outputBaseName(sampleQuote()));
  assert.equal(
    outputBaseName(q1({ status: 'final' })),
    '견적서_테스트산업(주)_조립라인 컨베이어 이설 공사_261203_R0',
  );
  for (const status of ['draft', 'review', 'imported']) {
    assert.ok(outputBaseName(q1({ status })).endsWith('_R0_초안'), status);
  }
});

test('outputBaseName: draft decides the _초안 mark when it is given', () => {
  // a final quote made on a PC that cannot make the official documents still carries the mark
  assert.ok(outputBaseName(q1({ status: 'final' }), { draft: true }).endsWith('_R0_초안'));
  assert.ok(outputBaseName(q1({ status: 'final' }), { draft: false }).endsWith('_R0'));
  assert.ok(outputBaseName(q1({ status: 'draft' }), { draft: false }).endsWith('_R0'));
  assert.equal(outputBaseName(q1({ status: 'final' }), { draft: undefined }), outputBaseName(q1({ status: 'final' })));
  assert.equal(outputBaseName(q1(), { draft: null }), outputBaseName(q1()));
});

test('outputBaseName: the internal cost workbook', () => {
  assert.equal(
    outputBaseName(sampleQuote(), { internal: true }),
    '[내부] 원가계산서_테스트산업(주)_조립라인 컨베이어 이설 공사_261203_R0_초안',
  );
  assert.equal(
    outputBaseName(q1({ status: 'final', rev: 2 }), { internal: true }),
    '[내부] 원가계산서_테스트산업(주)_조립라인 컨베이어 이설 공사_261203_R2',
  );
});

test('outputBaseName carries the revision number', () => {
  assert.ok(outputBaseName(q1({ rev: 1 })).endsWith('_261203_R1_초안'));
  assert.ok(outputBaseName(q1({ rev: 12, status: 'final' })).endsWith('_261203_R12'));
  for (const rev of [undefined, null, -1, 1.5, '3', NaN]) {
    const q = sampleQuote();
    q.meta.rev = rev;
    assert.ok(outputBaseName(q).endsWith('_261203_R0_초안'), String(rev));
  }
});

test('outputBaseName writes 000000 for an empty or invalid date', () => {
  for (const date of ['', '2026-02-31', '2026/12/03', '20261203', '26-12-03', null, undefined, 46359]) {
    const q = sampleQuote();
    q.header.date = date;
    assert.equal(outputBaseName(q), '견적서_테스트산업(주)_조립라인 컨베이어 이설 공사_000000_R0_초안', String(date));
  }
  const noDate = sampleQuote();
  delete noDate.header.date;
  assert.ok(outputBaseName(noDate).endsWith('_000000_R0_초안'));
  assert.ok(outputBaseName(q1({ date: '2009-01-05' })).includes('_090105_'));
  assert.ok(outputBaseName(q1({ date: '2100-12-31' })).includes('_001231_'));
});

test('outputBaseName cuts the customer to 30 and the project to 40 code points', () => {
  const name = outputBaseName(q1({ customer: '가'.repeat(31), project: '나'.repeat(60) }));
  assert.equal(name, `견적서_${'가'.repeat(30)}_${'나'.repeat(40)}_261203_R0_초안`);
  const internal = outputBaseName(q1({ customer: '가'.repeat(31), project: '나'.repeat(60) }), { internal: true });
  assert.equal(internal, `[내부] 원가계산서_${'가'.repeat(30)}_${'나'.repeat(40)}_261203_R0_초안`);
});

test('outputBaseName survives hostile and empty texts', () => {
  assert.equal(outputBaseName(q1({ customer: '', project: '' })), '견적서_미정_미정_261203_R0_초안');
  assert.equal(outputBaseName(q1({ customer: 'A/B', project: 'x:y?' })), '견적서_AB_xy_261203_R0_초안');
  assert.equal(outputBaseName(q1({ customer: 'CON', project: 'prn.' })), '견적서_CON__prn__261203_R0_초안');
  assert.equal(
    outputBaseName(q1({ customer: '거래처 🏭', project: '줄\n바꿈\u0000 공사...' })),
    '견적서_거래처 🏭_줄 바꿈 공사_261203_R0_초안',
  );
  assert.equal(outputBaseName(null), '견적서_미정_미정_000000_R0_초안');
  assert.equal(outputBaseName({ header: {}, meta: {} }, { internal: true }), '[내부] 원가계산서_미정_미정_000000_R0_초안');
});

test('every name stays a legal file name for hostile customers and projects', () => {
  const hostile = [
    'a/b:c*?"<>|. ', '....', ' ', '\u0000', 'CON', 'nul', 'COM1', 'LPT9.txt', '..\\..\\x', '😀'.repeat(60),
    '👨\u200D👩\u200D👧\u200D👦'.repeat(8), '가'.repeat(100), '\uD800', 'x\u202Ey', '=1+1', '-@+', '\t\r\n', '~$a', '.a',
    '\u1112\u1161\u11AB'.repeat(45), 'a'.repeat(300), '끝에 점.', '끝에 공백 ',
  ];
  for (const customer of hostile) {
    for (const project of hostile) {
      const q = q1({ customer, project });
      const work = workFileName(q);
      assert.ok(work.endsWith('.json'));
      assertSafeName(work, `work ${JSON.stringify([customer, project])}`);
      assert.doesNotMatch(work, /^[.~]/, 'listed by the quote list');
      assert.doesNotMatch(work, RESERVED);
      assert.ok(codePoints(work) <= 31 + 1 + 41 + 5);
      for (const internal of [false, true]) {
        const base = outputBaseName(q, { internal });
        assertSafeName(base, `output ${JSON.stringify([customer, project])}`);
        assertSafeName(`${base}.xlsx`, 'with extension');
        assert.match(base, internal ? /^\[내부\] 원가계산서_/ : /^견적서_/);
        assert.match(base, /_261203_R0_초안$/);
      }
    }
  }
});

test('names.js is pure: no browser or Node globals, imports only core modules', () => {
  const source = readFileSync(new URL('../../../quote/js/core/names.js', import.meta.url), 'utf8');
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /\b(window|document|DOMParser|Blob|fetch|localStorage|navigator|process|Buffer|require)\b/);
  assert.doesNotMatch(code, /console\./);
  assert.doesNotMatch(code, /Math\.random|Date\.now|new Date/);
  for (const m of code.matchAll(/from\s+'([^']+)'/g)) {
    assert.ok(['./num.js', './model.js', './labels.js'].includes(m[1]), `names.js imports ${m[1]}`);
  }
  assert.ok(source.endsWith('\n') && !source.includes('\r') && !source.includes('\t'));
  // every special character is written as an escape, so that nobody has to guess what a blank in a pattern is
  assert.doesNotMatch(source, /[\u0000-\u0009\u000B-\u001F\u007F-\u00A0\u00AD\u061C\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFE0F\uFEFF]/);
});
