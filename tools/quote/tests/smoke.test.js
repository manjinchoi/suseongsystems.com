import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { zipSync, unzipSync, strToU8, strFromU8 } from '../../../quote/js/vendor/fflate.js';

const VENDOR = new URL('../../../quote/js/vendor/', import.meta.url);

test('vendored zip library round-trips Korean text', () => {
  const zipped = zipSync({ 'a/글.txt': strToU8('견적 작성 — 합계 20,000,000원') }, { level: 6 });
  const back = unzipSync(zipped);
  assert.deepEqual(Object.keys(back), ['a/글.txt']);
  assert.equal(strFromU8(back['a/글.txt']), '견적 작성 — 합계 20,000,000원');
});

test('vendored files are the pinned ones (README lists the same sha256)', () => {
  const readme = readFileSync(new URL('README.md', VENDOR), 'utf8');
  for (const name of ['preact.js', 'hooks.js', 'htm.js', 'fflate.js']) {
    const sha = createHash('sha256').update(readFileSync(new URL(name, VENDOR))).digest('hex');
    assert.ok(readme.includes(sha), `${name} sha256 ${sha} is not in vendor/README.md`);
  }
});

test('the page shell has no inline script or style and keeps the security policy', () => {
  const page = readFileSync(new URL('../../../quote/index.html', import.meta.url), 'utf8');
  assert.match(page, /<meta name="robots" content="noindex">/);
  assert.match(page, /default-src 'none'; script-src 'self'; style-src 'self'/);
  assert.doesNotMatch(page, /<style[\s>]/);
  assert.doesNotMatch(page, /\sstyle="/);
  assert.doesNotMatch(page, /<script(?![^>]*\ssrc=)[^>]*>/);
  assert.doesNotMatch(page, /https?:\/\//);
});
