import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { exampleSource } from '../src/views/build-source.ts';

test('the real Rust example renders and copies identically with CRLF', () => {
  const source = readFileSync(new URL('../../examples/bank-approval/src/lib.rs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const result = exampleSource(source.replace(/\n/g, '\r\n'));
  assert.deepEqual(result, exampleSource(source));
  assert.match(result.code, /\.consume_spei\(/);
  assert.doesNotMatch(result.whole, /shown on the site|#\[cfg\(test\)\]/);
});
