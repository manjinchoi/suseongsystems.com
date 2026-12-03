import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { textWidthPx, fitOneLine, lineCount, rowHeightFor } from '../../../quote/js/core/textfit.js';

// Widths below are worked out by hand from the model of the plan (Task 2, Step 3), in em of the font size:
// Hangul / CJK / full-width 1.0, ASCII capitals and digits 0.62, small letters 0.55, space 0.33,
// . , : ; ' | ! i l I ( ) [ ] 0.36, everything else 0.62, bold x 1.06, px = em x pt x 96 / 72.
// At 7.5 pt one em is exactly 10 px, at 9 pt 12 px, at 15 pt 20 px.

// ---------------------------------------------------------------------------------------------------------------
// The test of the plan (Task 2, Step 1), unchanged.
// ---------------------------------------------------------------------------------------------------------------

test('textfit', () => {
  assert.ok(textWidthPx('가나다', 10) > textWidthPx('abc', 10));
  assert.ok(textWidthPx('가', 10, true) > textWidthPx('가', 10));
  assert.deepEqual(fitOneLine('짧음', 10, 140), { sizePt: 10, fits: true });
  const f = fitOneLine('가상 설비 시험장치 제작 설치 일식', 10, 140);
  assert.ok(f.sizePt < 10 && f.sizePt >= 8);
  assert.equal(fitOneLine('가'.repeat(60), 10, 140).fits, false);
  assert.equal(lineCount('가'.repeat(60), 11, 497), 2);
  assert.equal(lineCount('a\nb', 11, 497), 2);
  assert.equal(rowHeightFor(1, 11, 18), 18);
  assert.equal(rowHeightFor(2, 11, 18), 33);
});

// ---------------------------------------------------------------------------------------------------------------
// textWidthPx
// ---------------------------------------------------------------------------------------------------------------

test('textWidthPx: every character class has the width of the model', () => {
  assert.equal(textWidthPx('가', 7.5), 10);
  assert.equal(textWidthPx('A', 7.5), 6.2);
  assert.equal(textWidthPx('Z', 7.5), 6.2);
  assert.equal(textWidthPx('0', 7.5), 6.2);
  assert.equal(textWidthPx('9', 7.5), 6.2);
  assert.equal(textWidthPx('a', 7.5), 5.5);
  assert.equal(textWidthPx('z', 7.5), 5.5);
  assert.equal(textWidthPx(' ', 7.5), 3.3);
  for (const ch of ".,:;'|!ilI()[]") assert.equal(textWidthPx(ch, 7.5), 3.6, `narrow ${ch}`);
  for (const ch of '-/=+%#@&*"<>?_{}~^`$\\') assert.equal(textWidthPx(ch, 7.5), 6.2, `other ${ch}`);
  for (const ch of 'ABCDEFGHJKLMNOPQRSTUVWXYZ0123456789') assert.equal(textWidthPx(ch, 7.5), 6.2, `capital or digit ${ch}`);
  for (const ch of 'abcdefghjkmnopqrstuvwxyz') assert.equal(textWidthPx(ch, 7.5), 5.5, `small letter ${ch}`);
  assert.equal(textWidthPx('\t', 7.5), 6.2);
  assert.equal(textWidthPx('가', 9), 12);
  assert.equal(textWidthPx('가', 15), 20);
  assert.equal(textWidthPx('A', 15), 12.4);
  assert.equal(textWidthPx('가', 36), 48);
});

test('textWidthPx: Hangul, Hanja, kana, full-width forms and the symbols Korean fonts draw full width count one em', () => {
  const wide = [
    '가', '힣', 'ㄱ', 'ㅏ', '見', '積', '書', '貴', '中', 'あ', 'ア', '、', '。', '\u3000', 'Ａ', '１', '（', '￦',
    '▷', '※', '□', '○', '●', '→', '①', '㈜', '㎡', '㎜', '℃', '…', '—',
  ];
  for (const ch of wide) assert.equal(textWidthPx(ch, 7.5), 10, `wide ${ch}`);
  assert.equal(textWidthPx('見     積     書', 7.5), 63); // 3 x 1.00 + 10 spaces x 0.33 = 6.30 em
  assert.equal(textWidthPx('ＡＢ１２', 7.5), 40);
  assert.equal(textWidthPx('▷※□㎡', 7.5), 40);
});

test('textWidthPx: other scripts and Latin-1 signs count 0.62 em, an emoji one em per code point', () => {
  for (const ch of ['é', '×', '·', '²', '°', '±', 'φ', 'Φ', 'ø', 'μ', 'Ж', '\u00a0']) {
    assert.equal(textWidthPx(ch, 7.5), 6.2, `other ${ch}`);
  }
  assert.equal(textWidthPx('😀', 7.5), 10); // one character although it is two UTF-16 units
  assert.equal(textWidthPx('😀😀', 7.5), 20);
  assert.equal(textWidthPx('👍🏽', 7.5), 20); // base + skin tone: two code points, counted wide on purpose
  assert.equal(textWidthPx('\ud83d', 7.5), 10); // a lone surrogate does not break the count
  assert.equal(textWidthPx('\ude00가', 7.5), 20);
  assert.equal(textWidthPx('가\ud83d', 7.5), 20);
});

test('textWidthPx: bold is 6 % wider', () => {
  assert.equal(textWidthPx('가', 7.5, true), 10.6);
  assert.equal(textWidthPx('가', 15, true), 21.2);
  assert.equal(textWidthPx('A', 7.5, true), 6.572);
  assert.equal(textWidthPx('가나다 abc', 7.5, true), 52.788); // 4.98 em x 10 px x 1.06
  assert.equal(textWidthPx('가', 7.5, false), 10);
  assert.equal(textWidthPx('', 11, true), 0);
  for (const text of ['조립라인 컨베이어 이설 공사', 'SS275 □100', 'a']) {
    for (const size of [8, 9.5, 11, 14]) {
      const plain = textWidthPx(text, size);
      const bold = textWidthPx(text, size, true);
      assert.ok(bold > plain);
      assert.ok(Math.abs(bold - plain * 1.06) < 1e-9);
    }
  }
});

test('textWidthPx: mixed Korean and ASCII strings add up character by character', () => {
  // 컨베이어(4.00) + space(0.33) + L(0.62) + =(0.62) + 1(0.62) + 8(0.62) + m(0.55) = 7.36 em
  assert.equal(textWidthPx('컨베이어 L=18m', 7.5), 73.6);
  assert.equal(textWidthPx('컨베이어 L=18m', 15), 147.2);
  // M / D(1.86) + space + 기준(2.00) + space + 3(0.62) .(0.36) 7(0.62) k(0.55) W(0.62) + space + 모터(2.00) = 9.62 em
  assert.equal(textWidthPx('M/D 기준 3.7kW 모터', 7.5), 96.2);
  // 테스트산업(5.00) + ((0.36) + 주(1.00) + )(0.36) + two spaces(0.66) + 貴中(2.00) = 9.38 em
  assert.equal(textWidthPx('테스트산업(주)  貴中', 7.5), 93.8);
  // SS275(3.10) + space(0.33) + □(1.00) + 100(1.86) = 6.29 em
  assert.equal(textWidthPx('SS275 □100', 7.5), 62.9);
  // the M/D note of the sample settings with its price filled in: 36.23 em
  const note = '▷ 인건비는 M/D(투입 인원 × 작업 일수) 기준이며 단가는 300,000원/일입니다.';
  assert.equal(textWidthPx(note, 7.5), 362.3);
  // the width of a text is the sum of the widths of its parts
  const parts = ['조립라인 ', '컨베이어', ' 이설 공사', ' (L=18m)'];
  const whole = textWidthPx(parts.join(''), 11);
  const sum = parts.reduce((acc, part) => acc + textWidthPx(part, 11), 0);
  assert.ok(Math.abs(whole - sum) < 1e-9);
  // and it grows in proportion to the font size
  assert.equal(textWidthPx('컨베이어 L=18m', 15), 2 * textWidthPx('컨베이어 L=18m', 7.5));
});

test('textWidthPx: the empty string is 0 wide; null, undefined and numbers are read as text', () => {
  assert.equal(textWidthPx('', 11), 0);
  assert.equal(textWidthPx('', 11, true), 0);
  assert.equal(textWidthPx(null, 11), 0);
  assert.equal(textWidthPx(undefined, 11), 0);
  assert.equal(textWidthPx(123, 7.5), 18.6);
  assert.equal(textWidthPx(-2.5, 7.5), textWidthPx('-2.5', 7.5));
});

test('textWidthPx: very long strings', () => {
  assert.equal(textWidthPx('가'.repeat(100000), 9), 1200000);
  assert.equal(textWidthPx('a'.repeat(100000), 7.5), 550000);
  assert.equal(textWidthPx('가나다 abc '.repeat(10000), 7.5), 531000);
  assert.equal(textWidthPx('😀'.repeat(50000), 7.5), 500000);
  assert.equal(textWidthPx('가a '.repeat(1000000), 7.5), 18800000); // three million characters, 1.88 em per group
});

test('textWidthPx refuses a font size that is not a positive number', () => {
  assert.throws(() => textWidthPx('a', 0), RangeError);
  assert.throws(() => textWidthPx('a', -11), RangeError);
  assert.throws(() => textWidthPx('a', NaN), TypeError);
  assert.throws(() => textWidthPx('a', Infinity), TypeError);
  assert.throws(() => textWidthPx('a', '11'), TypeError);
  assert.throws(() => textWidthPx('a'), TypeError);
});

// ---------------------------------------------------------------------------------------------------------------
// fitOneLine
// ---------------------------------------------------------------------------------------------------------------

test('fitOneLine keeps the base size when the text fits, the edge included', () => {
  assert.deepEqual(fitOneLine('', 10, 50), { sizePt: 10, fits: true });
  assert.deepEqual(fitOneLine(null, 10, 50), { sizePt: 10, fits: true });
  assert.deepEqual(fitOneLine('테스트산업(주)  貴中', 13, 346, { minPt: 9 }), { sizePt: 13, fits: true });
  // 9 x 1.00 + A 0.62 + a 0.55 + space 0.33 = 10.50 em = exactly 140 px at 10 pt
  const edge = `${'가'.repeat(9)}Aa `;
  assert.equal(textWidthPx(edge, 10), 140);
  assert.deepEqual(fitOneLine(edge, 10, 140), { sizePt: 10, fits: true });
  assert.deepEqual(fitOneLine(edge, 10, 139.9), { sizePt: 9.5, fits: true });
});

test('fitOneLine lowers the size in half-point steps and stops at the first size that fits', () => {
  const text = '가'.repeat(12); // 160 px at 10 pt, 16 px per point
  assert.deepEqual(fitOneLine(text, 10, 160), { sizePt: 10, fits: true });
  assert.deepEqual(fitOneLine(text, 10, 159), { sizePt: 9.5, fits: true });
  assert.deepEqual(fitOneLine(text, 10, 152), { sizePt: 9.5, fits: true });
  assert.deepEqual(fitOneLine(text, 10, 151), { sizePt: 9, fits: true });
  assert.deepEqual(fitOneLine(text, 10, 140), { sizePt: 8.5, fits: true });
  assert.deepEqual(fitOneLine(text, 10, 128), { sizePt: 8, fits: true });
  assert.deepEqual(fitOneLine(text, 13, 346, { minPt: 9 }), { sizePt: 13, fits: true });
  assert.deepEqual(fitOneLine(text, 36, 346), { sizePt: 21.5, fits: true });
});

test('fitOneLine never goes below minPt and says so with fits: false', () => {
  const text = '가'.repeat(12);
  assert.deepEqual(fitOneLine(text, 10, 127), { sizePt: 8, fits: false });
  assert.deepEqual(fitOneLine(text, 10, 100), { sizePt: 8, fits: false });
  assert.deepEqual(fitOneLine(text, 10, 100, { minPt: 6 }), { sizePt: 6, fits: true });
  assert.deepEqual(fitOneLine(text, 10, 100, { minPt: 7 }), { sizePt: 7, fits: false });
  assert.deepEqual(fitOneLine(text, 10, 100, { minPt: 10 }), { sizePt: 10, fits: false });
  assert.deepEqual(fitOneLine('가'.repeat(60), 10, 140), { sizePt: 8, fits: false });
  assert.deepEqual(fitOneLine('가상 설비 시험장치 제작 설치 일식', 10, 140), { sizePt: 8, fits: false });
  assert.deepEqual(fitOneLine('가'.repeat(100000), 11, 346, { minPt: 9 }), { sizePt: 9, fits: false });
  // a base size already below minPt is kept: the text is never made larger
  assert.deepEqual(fitOneLine('가', 7, 100, { minPt: 8 }), { sizePt: 7, fits: true });
  assert.deepEqual(fitOneLine('가'.repeat(60), 7, 100, { minPt: 8 }), { sizePt: 7, fits: false });
  // a base size that is not on the half-point grid still ends exactly at minPt
  assert.deepEqual(fitOneLine(text, 10.25, 140), { sizePt: 8.75, fits: true });
  assert.deepEqual(fitOneLine(text, 10.25, 139), { sizePt: 8.25, fits: true });
  assert.deepEqual(fitOneLine(text, 10.25, 131), { sizePt: 8, fits: true });
  assert.deepEqual(fitOneLine(text, 10.25, 127), { sizePt: 8, fits: false });
});

test('fitOneLine measures bold text when asked', () => {
  const text = '가'.repeat(10); // 133.33 px at 10 pt, 141.33 px in bold
  assert.deepEqual(fitOneLine(text, 10, 140), { sizePt: 10, fits: true });
  assert.deepEqual(fitOneLine(text, 10, 140, { bold: false }), { sizePt: 10, fits: true });
  assert.deepEqual(fitOneLine(text, 10, 140, { bold: true }), { sizePt: 9.5, fits: true });
  assert.deepEqual(fitOneLine(text, 10, 140, { bold: true, minPt: 10 }), { sizePt: 10, fits: false });
});

test('fitOneLine refuses sizes and widths that are not positive numbers', () => {
  assert.throws(() => fitOneLine('a', 0, 100), RangeError);
  assert.throws(() => fitOneLine('a', 10, 0), RangeError);
  assert.throws(() => fitOneLine('a', 10, -5), RangeError);
  assert.throws(() => fitOneLine('a', 10, NaN), TypeError);
  assert.throws(() => fitOneLine('a', 10), TypeError);
  assert.throws(() => fitOneLine('a', '10', 100), TypeError);
  assert.throws(() => fitOneLine('a', 10, 100, { minPt: 0 }), RangeError);
  assert.throws(() => fitOneLine('a', 10, 100, { minPt: '8' }), TypeError);
});

// ---------------------------------------------------------------------------------------------------------------
// lineCount
// ---------------------------------------------------------------------------------------------------------------

test('lineCount: at least one line, one more for every line break', () => {
  assert.equal(lineCount('', 11, 497), 1);
  assert.equal(lineCount(null, 11, 497), 1);
  assert.equal(lineCount(undefined, 11, 497), 1);
  assert.equal(lineCount('a', 11, 497), 1);
  assert.equal(lineCount('a\nb', 11, 497), 2);
  assert.equal(lineCount('a\r\nb', 11, 497), 2);
  assert.equal(lineCount('\n', 11, 497), 2);
  assert.equal(lineCount('a\n', 11, 497), 2);
  assert.equal(lineCount('a\n\nb', 11, 497), 3);
  assert.equal(lineCount(`${'가'.repeat(60)}\n짧음`, 11, 497), 3);
  assert.equal(lineCount(`짧음\n${'가'.repeat(60)}\n\n${'가'.repeat(60)}`, 11, 497), 6);
});

test('lineCount keeps 6 % in hand and is exact at the edge', () => {
  const text = '가'.repeat(10); // exactly 100 px at 7.5 pt
  assert.equal(lineCount(text, 7.5, 1000), 1);
  assert.equal(lineCount(text, 7.5, 106.01), 1);
  assert.equal(lineCount(text, 7.5, 106), 1); // 100 x 1.06 / 106 is exactly one line
  assert.equal(lineCount(text, 7.5, 105.99), 2);
  assert.equal(lineCount(text, 7.5, 100), 2);
  assert.equal(lineCount(text, 7.5, 53), 2);
  assert.equal(lineCount(text, 7.5, 52.99), 3);
  assert.equal(lineCount(text, 7.5, 10), 11);
  assert.equal(lineCount(text, 7.5, 106, true), 2); // bold is wider
  assert.equal(lineCount(text, 7.5, 113, true), 1); // 106 x 1.06 = 112.36 px
  assert.equal(lineCount(text, 15, 106), 2);
  assert.equal(lineCount(text, 15, 212), 1);
  const wide = '가'.repeat(2500); // 25,000 px at 7.5 pt; bold 26,500 px; with the 6 % exactly 28,090 px
  assert.equal(lineCount(wide, 7.5, 28090, true), 1);
  assert.equal(lineCount(wide, 7.5, 28089, true), 2);
  assert.equal(lineCount(wide, 7.5, 26500), 1);
  assert.equal(lineCount(wide, 7.5, 26499), 2);
});

test('lineCount: mixed text and the note of the sample settings', () => {
  const note = '▷ 인건비는 M/D(투입 인원 × 작업 일수) 기준이며 단가는 300,000원/일입니다.';
  // 36.23 em: 531.4 px at 11 pt (563.3 px in bold) against the 491 px of the cover's note cell
  assert.equal(lineCount(note, 11, 491), 2);
  assert.equal(lineCount(note, 11, 491, true), 2);
  assert.equal(lineCount(note, 11, 600, true), 1);
  assert.equal(lineCount('▷ 부가가치세 별도', 11, 491, true), 1);
  assert.equal(lineCount('조립라인 컨베이어 이설 공사', 11, 334, true), 1);
  assert.equal(lineCount('가나다 abc ABC 123', 7.5, 60), 2); // 3.00 + 0.33 + 1.65 + 0.33 + 1.86 + 0.33 + 1.86 = 9.36 em = 93.6 px
  assert.equal(lineCount('가나다 abc ABC 123', 7.5, 99.3), 1);
  assert.equal(lineCount('가나다 abc ABC 123', 7.5, 99.2), 2);
});

test('lineCount: very long strings', () => {
  const long = '가'.repeat(100000); // 1,200,000 px at 9 pt
  assert.equal(lineCount(long, 9, 600), 2120); // 1,200,000 x 1.06 / 600 is exactly 2,120
  assert.equal(lineCount(long, 9, 599.99), 2121);
  assert.equal(lineCount(long, 9, 600, true), 2248); // 2,120 x 1.06 = 2,247.2
  assert.equal(lineCount('가나다 abc '.repeat(10000), 7.5, 500), 1126); // 531,000 x 1.06 / 500 = 1,125.72
  assert.equal(lineCount(`${long}\n${long}`, 9, 600), 4240);
  assert.equal(lineCount('\n'.repeat(5000), 9, 600), 5001);
});

test('lineCount refuses sizes and widths that are not positive numbers', () => {
  assert.throws(() => lineCount('a', 11, 0), RangeError);
  assert.throws(() => lineCount('a', 11, -1), RangeError);
  assert.throws(() => lineCount('a', 0, 100), RangeError);
  assert.throws(() => lineCount('a', 11, NaN), TypeError);
  assert.throws(() => lineCount('a', 11, Infinity), TypeError);
  assert.throws(() => lineCount('a', 11), TypeError);
  assert.throws(() => lineCount('a', '11', 100), TypeError);
});

// ---------------------------------------------------------------------------------------------------------------
// rowHeightFor
// ---------------------------------------------------------------------------------------------------------------

test('rowHeightFor = max(base height, lines x ceil(size x 1.3) + 3)', () => {
  assert.equal(rowHeightFor(3, 11, 18), 48);
  assert.equal(rowHeightFor(4, 11, 18), 63);
  assert.equal(rowHeightFor(1, 9, 18), 18);
  assert.equal(rowHeightFor(2, 9, 21), 27);
  assert.equal(rowHeightFor(1, 16, 21), 24);
  assert.equal(rowHeightFor(2, 10, 24), 29);
  assert.equal(rowHeightFor(3, 9, 24), 39);
  assert.equal(rowHeightFor(1, 10, 15), 16);
  assert.equal(rowHeightFor(2, 10.5, 18), 31);
  assert.equal(rowHeightFor(1, 11, 19.5), 19.5);
  assert.equal(rowHeightFor(1, 11, 25.5), 25.5);
  assert.equal(rowHeightFor(0, 11, 18), 18);
  assert.equal(rowHeightFor(100, 11, 18), 1503);
  // sizes whose 1.3-fold is a whole number must not pick up a rounding error
  assert.equal(rowHeightFor(1, 10, 0), 16);
  assert.equal(rowHeightFor(1, 20, 0), 29);
  assert.equal(rowHeightFor(1, 30, 0), 42);
  for (let half = 2; half <= 818; half += 1) {
    const size = half / 2;
    const exact = Math.floor((half * 13 + 19) / 20); // ceil(size x 1.3) in whole numbers
    assert.equal(rowHeightFor(1, size, 0), exact + 3, `size ${size}`);
    assert.equal(rowHeightFor(7, size, 0), 7 * exact + 3, `size ${size}, 7 lines`);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Determinism and purity
// ---------------------------------------------------------------------------------------------------------------

test('textfit.js is plain arithmetic: no canvas, no DOM, no imports', () => {
  const source = readFileSync(new URL('../../../quote/js/core/textfit.js', import.meta.url), 'utf8');
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(
    code,
    /\b(window|document|DOMParser|Blob|fetch|localStorage|navigator|process|Buffer|require|canvas|OffscreenCanvas|measureText)\b/i,
  );
  assert.doesNotMatch(code, /console\./);
  assert.doesNotMatch(code, /\bimport\b/);
  assert.doesNotMatch(code, /Math\.random|Date\.now|new Date/);
  assert.ok(source.endsWith('\n') && !source.includes('\r') && !source.includes('\t'));
});
