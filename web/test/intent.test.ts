import assert from 'node:assert/strict';
import test from 'node:test';
import { INTENT_LIMIT, INTENT_PREFIX, INTENT_STORAGE, MISSING_EXPIRY, UNKNOWN_TRANSACTION, createIntentJournal, type Lookup } from '../src/intent.ts';
import { PendingTransactionError } from '../src/patient.ts';
import { memoryStorage } from './memory-storage.ts';

type Input = { kind: 'redeem'; amount: string };
const input = (): Input => ({ kind: 'redeem', amount: '10.00' });
const failed = () => new Error('failed on ledger');
const tx = (hash: string, maxTime?: number) => ({
  tx: { hash: () => hash, toXDR: () => `signed:${hash}`, timeBounds: { maxTime }, ledgerBounds: { maxLedger: 55 } }, sentAfter: 100,
});
const missing = (oldest: number, latest: number): Lookup => ({ status: 'NOT_FOUND', oldestLedgerCloseTime: oldest, latestLedgerCloseTime: latest });

function fixture() {
  const storage = memoryStorage(), sent: string[] = [], completed: string[] = [];
  const statuses = new Map<string, Lookup>();
  const options = {
    storage: () => storage, waits: [0],
    check: async (hash: string) => statuses.get(hash) ?? missing(90, 110),
    submit: async (xdr: string) => { sent.push(xdr); },
    finish: async ({ input }: { input: Input }) => { completed.push(input.amount); return input.amount; },
  };
  return { storage, sent, completed, statuses, options, journal: createIntentJournal<Input>(options) };
}

test('independent tabs retain both intents across a stale page-state save and reconcile without a click', async () => {
  const { journal, storage, sent, options, statuses, completed } = fixture();
  const otherTab = createIntentJournal<Input>(options);
  const key = 'proof-of-wire/v2';
  storage.setItem(key, '{"theme":"dark"}');
  const stale = storage.getItem(key)!;
  await assert.rejects(journal.run('draft-a', input, async () => tx('hash-a', 120), { failed }), PendingTransactionError);
  await assert.rejects(otherTab.run('draft-b', input, async () => tx('hash-b', 120), { failed }), PendingTransactionError);
  storage.setItem(key, stale);
  const a = JSON.parse(storage.getItem(INTENT_PREFIX + 'draft-a')!);
  const b = JSON.parse(storage.getItem(INTENT_PREFIX + 'draft-b')!);
  assert.notEqual(a.intentId, b.intentId);
  assert.deepEqual(a.signed, { hash: 'hash-a', xdr: 'signed:hash-a', maxTime: 120, maxLedger: 55, sentAfter: 100 });
  assert.equal(b.signed.xdr, 'signed:hash-b');
  statuses.set('hash-a', { status: 'SUCCESS' });
  statuses.set('hash-b', missing(100, 121));
  assert.equal(await otherTab.reconcile((error) => assert.fail(String(error))), true);
  assert.equal(storage.length, 1);
  assert.deepEqual(completed, ['10.00']);
  assert.deepEqual(sent, ['signed:hash-a', 'signed:hash-b']);
});

test('a shared action lock serializes tabs and preserves the first action inputs', async () => {
  const { options, sent, statuses } = fixture();
  const locks = new Map<string, Promise<unknown>>();
  const lock = <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const run = (locks.get(key) ?? Promise.resolve()).catch(() => {}).then(task);
    locks.set(key, run);
    return run;
  };
  const first = createIntentJournal<Input>({ ...options, lock });
  const second = createIntentJournal<Input>({ ...options, lock });
  const results = await Promise.allSettled([
    first.run('same-draft', input, async () => tx('first', 120), { failed }),
    second.run('same-draft', () => ({ kind: 'redeem', amount: '99.00' }), async () => tx('duplicate', 120), { failed }),
  ]);
  assert.ok(results.every((result) => result.status === 'rejected' && result.reason instanceof PendingTransactionError));
  statuses.set('first', { status: 'SUCCESS' });
  assert.equal(await second.run('same-draft', () => assert.fail(), async () => assert.fail(), { failed }), '10.00');
  assert.deepEqual(sent, ['signed:first']);
});

test('NOT_FOUND outside retained history blocks replacement, even after expiry', async () => {
  const { journal, statuses, sent, storage, options } = fixture();
  await assert.rejects(journal.run('gap', input, async () => tx('hash', 120), { failed }), PendingTransactionError);
  statuses.set('hash', missing(101, 121));
  await assert.rejects(journal.run('gap', () => assert.fail(), async () => assert.fail(), { failed }), { message: UNKNOWN_TRANSACTION });
  assert.equal(await journal.reconcile((e) => assert.match(String(e), /could not be verified/)), false);
  assert.ok(storage.getItem(INTENT_PREFIX + 'gap'));
  const verified = createIntentJournal<Input>({ ...options, verify: async () => ({ resolvedId: '42' }) });
  assert.equal(await verified.run('gap', () => assert.fail(), async () => assert.fail(), { failed }), '10.00');
  assert.deepEqual(sent, ['signed:hash']);
});

test('only FAILED or covered NOT_FOUND strictly after maxTime permits a new hash', async () => {
  const { journal, statuses, sent } = fixture();
  for (const [action, lookup] of [['failed', { status: 'FAILED' }], ['expired', missing(100, 121)]] as const) {
    await assert.rejects(journal.run(action, input, async () => tx(action, 120), { failed }), PendingTransactionError);
    statuses.set(action, missing(90, 120)); // maxLedger and equality at maxTime cannot authorize a replacement.
    await assert.rejects(journal.run(action, () => assert.fail(), async () => assert.fail(), { failed }), PendingTransactionError);
    statuses.set(action, lookup);
    statuses.set(action + '-new', { status: 'SUCCESS' });
    assert.equal(await journal.run(action, input, async () => tx(action + '-new', 130), { failed }), '10.00');
  }
  assert.deepEqual(sent, ['signed:failed', 'signed:failed-new', 'signed:expired', 'signed:expired-new']);
});

test('a transaction without finite maxTime and a failed storage write both prevent submission', async () => {
  const { journal, storage, sent } = fixture();
  for (const invalid of [undefined, 0, Infinity]) {
    await assert.rejects(journal.run('bounds', input, async () => tx('old', invalid), { failed }), { message: MISSING_EXPIRY });
  }
  const write = storage.setItem;
  storage.setItem = () => { throw new Error('quota'); };
  await assert.rejects(journal.run('quota', input, async () => assert.fail('must persist before signing'), { failed }), { message: INTENT_STORAGE });
  storage.setItem = write;
  await assert.rejects(journal.run('quota', input, async () => {
    assert.ok(storage.getItem(INTENT_PREFIX + 'quota'));
    storage.setItem = () => { throw new Error('quota while saving XDR'); };
    return tx('xdr', 120);
  }, { failed }), { message: INTENT_STORAGE });
  assert.deepEqual(sent, []);
});

test('legacy hashes without validity metadata stay blocked and the active intent count is bounded', async () => {
  const { journal, statuses, sent } = fixture();
  journal.importLegacy('legacy', { hash: 'legacy' }, input());
  statuses.set('legacy', missing(50, 1000));
  await assert.rejects(journal.run('legacy', () => assert.fail(), async () => assert.fail(), { failed }), { message: UNKNOWN_TRANSACTION });
  for (let i = 0; i < 63; i++) {
    await assert.rejects(journal.run(String(i), input, async () => tx(String(i), 120), { failed }), PendingTransactionError);
  }
  await assert.rejects(journal.run('overflow', input, async () => assert.fail(), { failed }), { message: INTENT_LIMIT });
  assert.equal(sent.length, 63);
});
