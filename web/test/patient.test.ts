// A dropped request is asked again; an answer from the network never is.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { rpc } from '@stellar/stellar-sdk';
import { again, late, lost, patient, sendWithRecovery } from '../src/patient.ts';

const none = [0, 0, 0];
const fails = (n: number, e: unknown, then: unknown) => { let i = 0; return async () => { if (i++ < n) throw e; return then; }; };
const server = (o: Record<string, unknown>) => patient({ getAccount: async () => 1, getLatestLedger: async () => 1, getLedgerEntries: async () => 1, getTransaction: async () => 1, simulateTransaction: async () => 1, sendTransaction: async () => 1, ...o } as never, none) as Record<string, (...a: unknown[]) => Promise<{ status: string }>>;

test('lost requests are told from answers', () => {
  for (const m of ['Failed to fetch', 'Network Error', 'Request failed with status code 503', 'timeout of 5000ms exceeded']) assert.ok(lost(new Error(m)), m);
  assert.ok(lost({ message: 'x', response: { status: 429 } }));
  for (const m of ['Account not found: G', 'HostError: Error(Contract, #5)', 'Request failed with status code 400']) assert.ok(!lost(new Error(m)), m);
});
test('asks again up to four times, and only for lost requests', async () => {
  assert.equal(await again(fails(3, new Error('Failed to fetch'), 'yes') as never, none), 'yes');
  await assert.rejects(again(fails(4, new Error('Failed to fetch'), 'yes') as never, none));
  await assert.rejects(again(fails(1, new Error('Error(Contract, #5)'), 'yes') as never, none), /Contract, #5/);
});
test('the RPC client waits out a busy network, and knows its own duplicate', async () => {
  const seen = ['TRY_AGAIN_LATER', 'TRY_AGAIN_LATER', 'PENDING'];
  assert.equal((await server({ sendTransaction: async () => ({ status: seen.shift() }) }).sendTransaction('tx')).status, 'PENDING');
  let n = 0;
  const twice = server({ sendTransaction: async () => { if (!n++) throw new Error('Failed to fetch'); return { status: 'DUPLICATE', hash: 'h' }; } });
  assert.deepEqual(await twice.sendTransaction('tx'), { status: 'PENDING', hash: 'h' });
  assert.equal((await server({ sendTransaction: async () => ({ status: 'ERROR' }) }).sendTransaction('tx')).status, 'ERROR');
});
test('an order the server has not seen yet is asked for again, a real refusal is not', async () => {
  const no = (contractName: string) => Object.assign(new Error(contractName), { contractName });
  assert.equal(await again(fails(2, no('NotFound'), 'BYB7') as never, none, late), 'BYB7');
  await assert.rejects(again(fails(1, no('BadSignature'), 'BYB7') as never, none, late), /BadSignature/);
});
test('a server that never answers does not hold the page: the request is dropped and asked again', async () => {
  let asked = 0;
  const s = http.createServer((_, res) => { if (asked++) res.setHeader('content-type', 'application/json').end('{"jsonrpc":"2.0","id":1,"result":{"entries":[],"latestLedger":7}}'); });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  try {
    const real = new rpc.Server(`http://127.0.0.1:${(s.address() as AddressInfo).port}`, { allowHttp: true, timeout: 200 });
    assert.equal((await patient(real, none).getLedgerEntries()).latestLedger, 7);
    assert.equal(asked, 2);
  } finally {
    s.closeAllConnections();
    s.close();
  }
});

test('sendWithRecovery uses previous tx result when it already succeeded (no double submission)', async () => {
  let submits = 0, checks = 0;
  const out = await sendWithRecovery({
    submit: async (recordHash) => {
      submits++;
      recordHash('tx-hash-1');
      throw new Error('timeout of 12000ms exceeded');
    },
    check: async (hash) => {
      checks++;
      assert.equal(hash, 'tx-hash-1');
      return { status: 'SUCCESS', result: 'order-42' };
    },
    waits: none,
  });
  assert.equal(out, 'order-42');
  assert.equal(submits, 1);
  assert.equal(checks, 1);
});

test('sendWithRecovery re-submits when previous tx confirmed FAILED', async () => {
  let submits = 0, checks = 0;
  const out = await sendWithRecovery({
    submit: async (recordHash) => {
      submits++;
      if (submits === 1) {
        recordHash('tx-hash-fail');
        throw new Error('Failed to fetch');
      }
      recordHash('tx-hash-ok');
      return 'second-ok';
    },
    check: async (hash) => {
      checks++;
      assert.equal(hash, 'tx-hash-fail');
      return { status: 'FAILED' };
    },
    waits: none,
  });
  assert.equal(out, 'second-ok');
  assert.equal(submits, 2);
  assert.equal(checks, 1);
});

test('sendWithRecovery waits while previous tx is still pending, then uses its result', async () => {
  let submits = 0;
  const statuses = [{ status: 'PENDING' }, { status: 'NOT_FOUND' }, { status: 'SUCCESS', result: 'settled' }];
  const out = await sendWithRecovery({
    submit: async (recordHash) => {
      submits++;
      recordHash('tx-pending');
      throw new Error('timeout');
    },
    check: async () => statuses.shift() ?? { status: 'PENDING' },
    waits: none,
    pollWaits: [0, 0, 0],
  });
  assert.equal(out, 'settled');
  assert.equal(submits, 1);
});

test('sendWithRecovery never double-sends if previous tx remains pending', async () => {
  let submits = 0;
  await assert.rejects(sendWithRecovery({
    submit: async (recordHash) => {
      submits++;
      recordHash('tx-stuck');
      throw new Error('timeout');
    },
    check: async () => ({ status: 'PENDING' }),
    waits: none,
    pollWaits: [0, 0],
  }), /timeout/);
  assert.equal(submits, 1);
});

test('sendWithRecovery retries normally when failure occurs before a tx hash exists', async () => {
  let submits = 0, checks = 0;
  const out = await sendWithRecovery({
    submit: async (recordHash) => {
      submits++;
      if (submits === 1) throw new Error('Failed to fetch');
      recordHash('tx-after-retry');
      return 'ok-no-prior-hash';
    },
    check: async () => { checks++; return { status: 'NOT_FOUND' }; },
    waits: none,
  });
  assert.equal(out, 'ok-no-prior-hash');
  assert.equal(submits, 2);
  assert.equal(checks, 0);
});

test('sendWithRecovery does not double-send when status lookup itself fails with a network error', async () => {
  let submits = 0, checks = 0;
  await assert.rejects(sendWithRecovery({
    submit: async (recordHash) => {
      submits++;
      recordHash('tx-uncertain');
      throw new Error('timeout');
    },
    check: async () => {
      checks++;
      throw new Error('Network Error');
    },
    waits: [0, 0],
  }), /Network Error/);
  assert.equal(submits, 1);
  assert.equal(checks, 3);
});

test('patient sendTransaction checks tx hash status before re-sending after a lost response', async () => {
  let sends = 0, lookups = 0;
  const tx = { hash: () => new Uint8Array([0xab, 0xcd]) };
  const s = server({
    sendTransaction: async () => { sends++; throw new Error('Failed to fetch'); },
    getTransaction: async (hash: string) => {
      lookups++;
      assert.equal(hash, 'abcd');
      return { status: 'SUCCESS' };
    },
  });
  assert.deepEqual(await s.sendTransaction(tx), { status: 'PENDING', hash: 'abcd' });
  assert.equal(sends, 1);
  assert.equal(lookups, 1);
});
