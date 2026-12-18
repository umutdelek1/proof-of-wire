// Every sentence on the site has a Spanish version, with the same blanks to fill in.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { es } from '../src/es.ts';

const root = new URL('../src/', import.meta.url);
const files = (fs.readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts') && !/^contracts|^i18n\.ts|^es\.ts/.test(f));
const used = new Set(['Open', 'Taken', 'Paid', 'Claimed', 'Challenged', 'Proven', 'Released', 'Refunded', 'Minted', 'Verified', 'Refused', 'Not run', 'Active', 'Not active yet', 'Not registered']);
for (const f of files) {
  const s = fs.readFileSync(new URL(f, root), 'utf8');
  for (const [, text] of s.matchAll(/\b(?:t|th|m)\(\s*'([^']+)'/g)) used.add(text);
  for (const [, a, b] of s.matchAll(/\bt\([^'()]*(?:\([^()]*\))?[^'()]*'([^']+)' : '([^']+)'/g)) { used.add(a); used.add(b); }
}

test('every sentence is translated, and none is left over', () => {
  assert.ok(used.size > 300);
  assert.deepEqual([...used].filter((k) => !es[k]), []);
  assert.deepEqual(Object.keys(es).filter((k) => !used.has(k)), []);
});
test('translations keep the blanks of the original', () => {
  const holes = (s: string) => [...s.matchAll(/\{\w+\}/g)].map(String).sort();
  for (const [en, spanish] of Object.entries(es)) assert.deepEqual(holes(spanish), holes(en), en);
});
