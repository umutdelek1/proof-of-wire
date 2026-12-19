// A dropped request is asked again; an answer from the network never is.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { Account, BASE_FEE, Keypair, Networks, Operation, SorobanDataBuilder, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { AssembledTransaction, basicNodeSigner } from '@stellar/stellar-sdk/contract';
import { es } from '../src/es.ts';
import {
  PENDING_TX_MESSAGE,
  PendingTransactionError,
  again,
  isUncertainSendError,
  late,
  lost,
  patient,
  pendingTxOf,
  sendWithRecovery,
  txBoundsOf,
  txExpired,
  txHashOf,
  type PendingTx,
  type PendingTxStore,
} from '../src/patient.ts';

const none = [0, 0, 0];
const fails = (n: number, e: unknown, then: unknown) => { let i = 0; return async () => { if (i++ < n) throw e; return then; }; };
const server = (o: Record<string, unknown>) => patient({ getAccount: async () => 1, getLatestLedger: async () => 1, getLedgerEntries: async () => 1, getTransaction: async () => 1, simulateTransaction: async () => 1, sendTransaction: async () => 1, ...o } as never, none) as Record<string, (...a: unknown[]) => Promise<{ status: string; hash?: string }>>;

/** Simulates localStorage-backed PendingTxStore across page reloads via a serialized JSON blob. */
function persistedStore(backing: { json: string | null }, key: string): PendingTxStore {
  const read = (): Record<string, PendingTx> => {
    try { return JSON.parse(backing.json ?? '{}'); } catch { return {}; }
  };
  return {
    get: () => {
      const m = read();
      return Object.hasOwn(m, key) ? m[key] : undefined;
    },
    set: (tx) => {
      const m = read();
      m[key] = tx;
      backing.json = JSON.stringify(m);
    },
    clear: () => {
      const m = read();
      delete m[key];
      backing.json = Object.keys(m).length ? JSON.stringify(m) : null;
    },
  };
}

function makeAccountEntryXdr(kp: Keypair, seq = 100n): string {
  const entry = new xdr.AccountEntry({
    accountId: kp.xdrAccountId(),
    balance: 1_000_000_000n,
    seqNum: seq,
    numSubEntries: 0,
    inflationDest: null,
    flags: 0,
    homeDomain: '',
    thresholds: new Uint8Array([1, 0, 0, 0]),
    signers: [],
    ext: xdr.AccountEntryExt.v0(),
  });
  return xdr.LedgerEntryData.account(entry).toXdr('base64');
}

function makeSuccessTxPayload(envelopeXdr: string, returnScVal: xdr.ScVal) {
  const resultXdr = new xdr.TransactionResult({
    feeCharged: 100n,
    result: xdr.TransactionResultResult.txSuccess([]),
    ext: xdr.TransactionResultExt.v0(),
  }).toXdr('base64');
  const resultMetaXdr = xdr.TransactionMeta.v3(new xdr.TransactionMetaV3({
    ext: xdr.ExtensionPoint.v0(),
    txChangesBefore: [],
    operations: [],
    txChangesAfter: [],
    sorobanMeta: new xdr.SorobanTransactionMeta({
      ext: xdr.SorobanTransactionMetaExt.v0(),
      events: [],
      returnValue: returnScVal,
      diagnosticEvents: [],
    }),
  })).toXdr('base64');
  return { envelopeXdr, resultXdr, resultMetaXdr };
}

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
  await assert.rejects(
    sendWithRecovery({
      submit: async (recordHash) => {
        submits++;
        recordHash('tx-stuck');
        throw new Error('timeout');
      },
      check: async () => ({ status: 'PENDING' }),
      waits: none,
      pollWaits: [0, 0],
    }),
    (e: unknown) => {
      assert.ok(e instanceof PendingTransactionError);
      assert.equal(e.hash, 'tx-stuck');
      assert.equal(e.message, PENDING_TX_MESSAGE);
      return true;
    },
  );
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

test('sendWithRecovery does not double-send when status lookup continuously fails with network errors', async () => {
  const backing = { json: null as string | null };
  const slot = persistedStore(backing, 'order:1:take');
  let submits = 0, checks = 0;

  await assert.rejects(
    sendWithRecovery({
      pending: slot,
      submit: async (recordPending) => {
        submits++;
        recordPending({ hash: 'tx-uncertain', maxTime: 5000 });
        throw new Error('timeout');
      },
      check: async () => {
        checks++;
        throw new Error('Network Error');
      },
      waits: [0, 0],
    }),
    (e: unknown) => {
      assert.ok(e instanceof PendingTransactionError);
      assert.equal(e.hash, 'tx-uncertain');
      assert.equal(e.message, PENDING_TX_MESSAGE);
      assert.match(String((e.cause as Error)?.message), /Network Error/);
      return true;
    },
  );
  assert.equal(submits, 1);
  assert.equal(checks, 3);
  assert.deepEqual(slot.get(), { hash: 'tx-uncertain', maxTime: 5000 });
  assert.ok(es[PENDING_TX_MESSAGE], 'Spanish translation exists for pending tx warning');

  // User clicks retry while status lookups still fail: still no new transaction sent
  await assert.rejects(
    sendWithRecovery({
      pending: slot,
      submit: async () => { submits++; return 'should-not-run'; },
      check: async () => { checks++; throw new Error('Failed to fetch'); },
      waits: [0, 0],
    }),
    (e: unknown) => e instanceof PendingTransactionError && e.hash === 'tx-uncertain',
  );
  assert.equal(submits, 1);
  assert.equal(checks, 6);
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

test('patient sendTransaction preserves uncertainty when retry after lost response returns ERROR', async () => {
  let sends = 0, lookups = 0;
  const tx = { hash: () => new Uint8Array([0xde, 0xad]) };
  const s = server({
    sendTransaction: async () => {
      sends++;
      if (sends === 1) throw new Error('Failed to fetch');
      return { status: 'ERROR', hash: 'dead' };
    },
    getTransaction: async (hash: string) => {
      lookups++;
      assert.equal(hash, 'dead');
      return { status: 'NOT_FOUND' };
    },
  });
  // Must NOT return ERROR as a definitive reject when attempt 1 was lost
  assert.deepEqual(await s.sendTransaction(tx), { status: 'PENDING', hash: 'dead' });
  assert.equal(sends, 2);
  assert.equal(lookups, 1);

  // Without a known tx hash, ERROR after a lost send rethrows the lost error instead of returning ERROR
  let sendsNoHash = 0;
  const noHash = server({
    sendTransaction: async () => {
      sendsNoHash++;
      if (sendsNoHash === 1) throw new Error('Failed to fetch');
      return { status: 'ERROR' };
    },
  });
  await assert.rejects(noHash.sendTransaction('opaque-tx'), /Failed to fetch/);
});

test('sendWithRecovery does not treat SendFailedError + unexpired NOT_FOUND as dropped', async () => {
  let submits = 0;
  const checks = [
    { status: 'NOT_FOUND', latestLedgerCloseTime: 1990 },
    { status: 'NOT_FOUND', latestLedgerCloseTime: 2000 }, // boundary: not yet strictly past maxTime
    { status: 'SUCCESS', result: 'recovered-after-error' },
  ];
  const out = await sendWithRecovery({
    submit: async (recordPending) => {
      submits++;
      recordPending({ hash: 'tx-1', maxTime: 2000 });
      throw new Error('Sending the transaction to the network failed!');
    },
    check: async (hash) => {
      assert.equal(hash, 'tx-1');
      return checks.shift() ?? { status: 'NOT_FOUND', latestLedgerCloseTime: 2000 };
    },
    retry: isUncertainSendError,
    waits: [0, 0],
    pollWaits: [0, 0],
  });
  assert.equal(out, 'recovered-after-error');
  assert.equal(submits, 1);
});

test('end-to-end SDK + patient RPC + sendWithRecovery: lost first send -> retry ERROR -> lagging NOT_FOUND -> SUCCESS sends only ONE hash', async () => {
  const kp = Keypair.random();
  const contractId = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4';
  const accountEntryXdr = makeAccountEntryXdr(kp, 100n);
  const submittedHashes = new Set<string>();
  const acceptedEnvelopes = new Map<string, string>();
  let sendCalls = 0;
  let getTxCalls = 0;
  const nowSec = Math.floor(Date.now() / 1000);

  const rpcHttp = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        id: number; method: string; params?: Record<string, unknown>;
      };
      const reply = (result: unknown) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }));
      };

      if (body.method === 'getLedgerEntries') {
        const keys = (body.params?.keys ?? []) as string[];
        return reply({
          latestLedger: 100,
          entries: [{ key: keys[0], xdr: accountEntryXdr, lastModifiedLedgerSeq: 99 }],
        });
      }
      if (body.method === 'simulateTransaction') {
        const rwKey = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: kp.xdrAccountId() }));
        return reply({
          latestLedger: 100,
          minResourceFee: '100',
          transactionData: new SorobanDataBuilder().setReadWrite([rwKey]).build().toXdr('base64'),
          results: [{ xdr: nativeToScVal(42n, { type: 'u64' }).toXdr('base64'), auth: [] }],
        });
      }
      if (body.method === 'sendTransaction') {
        sendCalls++;
        const xdrStr = String(body.params?.transaction ?? '');
        const parsed = TransactionBuilder.fromXDR(xdrStr, Networks.TESTNET);
        const hash = txHashOf(parsed)!;
        submittedHashes.add(hash);

        if (sendCalls === 1) {
          // Network actually accepted tx #1, but HTTP response is dropped (503 / lost)
          acceptedEnvelopes.set(hash, xdrStr);
          res.statusCode = 503;
          res.end('Service Unavailable');
          return;
        }
        // Second send of the SAME signed tx gets ERROR (e.g. txBadSeq because #1 already executed)
        return reply({ status: 'ERROR', hash, latestLedger: 100, latestLedgerCloseTime: String(nowSec) });
      }
      if (body.method === 'getTransaction') {
        getTxCalls++;
        const hash = String(body.params?.hash ?? '');
        // First two lookups hit a lagging RPC node that still reports NOT_FOUND (tx not expired)
        if (getTxCalls <= 2) {
          return reply({
            status: 'NOT_FOUND',
            latestLedger: 100 + getTxCalls,
            latestLedgerCloseTime: String(nowSec + getTxCalls),
            oldestLedger: 1,
            oldestLedgerCloseTime: String(nowSec - 3600),
          });
        }
        const envXdr = acceptedEnvelopes.get(hash);
        assert.ok(envXdr, `RPC only accepted original hash, got unexpected ${hash}`);
        const payload = makeSuccessTxPayload(envXdr, nativeToScVal(42n, { type: 'u64' }));
        return reply({
          status: 'SUCCESS',
          latestLedger: 103,
          latestLedgerCloseTime: String(nowSec + 5),
          oldestLedger: 1,
          oldestLedgerCloseTime: String(nowSec - 3600),
          ledger: 101,
          createdAt: nowSec + 1,
          applicationOrder: 1,
          feeBump: false,
          ...payload,
        });
      }
      res.statusCode = 400;
      res.end('unexpected method ' + body.method);
    });
  });

  await new Promise<void>((r) => rpcHttp.listen(0, '127.0.0.1', r));
  try {
    const rpcUrl = `http://127.0.0.1:${(rpcHttp.address() as AddressInfo).port}`;
    const rpcServer = patient(new rpc.Server(rpcUrl, { allowHttp: true, timeout: 2000 }), [0, 0]);
    const backing = { json: null as string | null };
    const slot = persistedStore(backing, 'order:42:take');
    const signer = basicNodeSigner(kp, Networks.TESTNET);

    let submits = 0;
    let lastTx: AssembledTransaction<bigint> | undefined;
    const sent = await sendWithRecovery({
      pending: slot,
      submit: async (recordPending) => {
        submits++;
        const tx = await AssembledTransaction.build<bigint>({
          contractId,
          method: 'take',
          args: [],
          rpcUrl,
          allowHttp: true,
          networkPassphrase: Networks.TESTNET,
          publicKey: kp.publicKey(),
          signTransaction: signer.signTransaction,
          server: rpcServer,
          fee: BASE_FEE,
          timeoutInSeconds: 5,
          parseResultXdr: (v) => scValToNative(v as xdr.ScVal) as bigint,
        });
        lastTx = tx;
        await tx.sign();
        const pending = pendingTxOf(tx.signed);
        assert.ok(pending?.hash);
        assert.ok(pending.maxTime && pending.maxTime > nowSec);
        recordPending(pending);
        return await tx.send({
          onSubmitted: (r) => {
            if (r?.hash) recordPending({ ...txBoundsOf(tx.signed), hash: r.hash });
          },
        });
      },
      check: (hash) => rpcServer.getTransaction(hash),
      onRecovered: (hash, resp) => {
        const r = resp as rpc.Api.GetSuccessfulTransactionResponse;
        const result = r.returnValue && lastTx ? lastTx.options.parseResultXdr(r.returnValue) : undefined;
        return { sendTransactionResponse: { hash }, getTransactionResponse: r, result } as never;
      },
      retry: isUncertainSendError,
      waits: [0, 0],
      pollWaits: [0, 0],
    });

    assert.equal(submits, 1, 'must never build or submit a second transaction');
    assert.equal(sendCalls, 2, 'patient retried the exact same signed tx once after 503');
    assert.equal(submittedHashes.size, 1, 'ONLY ONE distinct transaction hash reached RPC');
    assert.equal(getTxCalls, 3, 'NOT_FOUND (patient) -> NOT_FOUND (lagging) -> SUCCESS');
    assert.equal(sent.getTransactionResponse?.status, 'SUCCESS');
    assert.equal(sent.result, 42n);
    assert.equal(slot.get(), undefined, 'pending slot cleared after SUCCESS');
  } finally {
    rpcHttp.closeAllConnections();
    rpcHttp.close();
  }
});

test('persisted pending hash survives a page reload and resolves without sending a second tx', async () => {
  const backing = { json: null as string | null };
  const actionKey = 'order:C123:7:claim';
  let firstSubmits = 0;

  // Before reload: submit times out and polling still sees unexpired NOT_FOUND
  await assert.rejects(
    sendWithRecovery({
      pending: persistedStore(backing, actionKey),
      submit: async (recordPending) => {
        firstSubmits++;
        recordPending({ hash: 'tx-before-reload', maxTime: 2000 });
        throw new Error('Waited 90 seconds for transaction to complete');
      },
      check: async (hash) => {
        assert.equal(hash, 'tx-before-reload');
        return { status: 'NOT_FOUND', latestLedgerCloseTime: 1950 };
      },
      retry: isUncertainSendError,
      waits: [0, 0],
      pollWaits: [0, 0],
    }),
    (e: unknown) => e instanceof PendingTransactionError && e.hash === 'tx-before-reload',
  );
  assert.equal(firstSubmits, 1);
  assert.ok(backing.json && backing.json.includes('tx-before-reload'), 'pending tx persisted in storage');

  // After page reload: fresh PendingTxStore reads from storage and resolves previous hash first
  let secondSubmits = 0;
  let checkedHash = '';
  const recovered = await sendWithRecovery({
    pending: persistedStore(backing, actionKey),
    submit: async () => {
      secondSubmits++;
      return 'unexpected-second-tx';
    },
    check: async (hash) => {
      checkedHash = hash;
      return { status: 'SUCCESS', result: 'recovered-after-reload' };
    },
    waits: [0, 0],
    pollWaits: [0, 0],
  });
  assert.equal(recovered, 'recovered-after-reload');
  assert.equal(checkedHash, 'tx-before-reload');
  assert.equal(secondSubmits, 0, 'zero new transactions created after reload');
  assert.equal(persistedStore(backing, actionKey).get(), undefined, 'pending entry cleared once resolved');
});

test('sendOps-style flow preserves hash when pollTransaction fails and resolves on next attempt', async () => {
  const kp = Keypair.random();
  const backing = { json: null as string | null };
  const actionKey = `ops:${kp.publicKey()}:create demo accounts`;
  const submittedHashes = new Set<string>();
  let phase: 'network-down' | 'recovered' = 'network-down';

  const fakeRpc = patient({
    getAccount: async () => new Account(kp.publicKey(), '50'),
    getLatestLedger: async () => ({ sequence: 100 }),
    getLedgerEntries: async () => ({ entries: [] }),
    simulateTransaction: async () => ({}),
    sendTransaction: async (signed: ReturnType<TransactionBuilder['build']>) => {
      const hash = txHashOf(signed)!;
      submittedHashes.add(hash);
      return { status: 'PENDING', hash };
    },
    getTransaction: async (hash: string) => {
      if (phase === 'network-down') throw new Error('Failed to fetch');
      return { status: 'SUCCESS', txHash: hash };
    },
    pollTransaction: async () => {
      throw new Error('Failed to fetch');
    },
  }, [0, 0]);

  const runSendOps = () => sendWithRecovery({
    pending: persistedStore(backing, actionKey),
    submit: async (recordPending) => {
      const account = await fakeRpc.getAccount();
      const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
        .addOperation(Operation.setOptions({}))
        .setTimeout(90)
        .build();
      tx.sign(kp);
      const pending = pendingTxOf(tx)!;
      recordPending(pending);
      const res = await fakeRpc.sendTransaction(tx);
      if (res.status !== 'PENDING') throw new Error('refused');
      const done = await fakeRpc.pollTransaction();
      return { hash: pending.hash, done };
    },
    check: (hash) => fakeRpc.getTransaction(hash),
    onRecovered: (hash, resp) => ({ hash, done: resp }),
    retry: isUncertainSendError,
    waits: [0, 0],
    pollWaits: [0, 0],
  });

  // Attempt 1: pollTransaction + status lookups fail with network error -> hash stays persisted
  await assert.rejects(runSendOps(), (e: unknown) => e instanceof PendingTransactionError);
  assert.equal(submittedHashes.size, 1);
  const stored = persistedStore(backing, actionKey).get();
  assert.ok(stored?.hash && submittedHashes.has(stored.hash));
  assert.ok(stored.maxTime && stored.maxTime > 0);

  // Attempt 2 while network still down: still refuses to submit a second tx
  await assert.rejects(runSendOps(), (e: unknown) => e instanceof PendingTransactionError);
  assert.equal(submittedHashes.size, 1);

  // Attempt 3 once RPC answers SUCCESS: recovers original hash with zero new submissions
  phase = 'recovered';
  const out = await runSendOps();
  assert.equal(out.hash, stored.hash);
  assert.equal((out.done as { status: string }).status, 'SUCCESS');
  assert.equal(submittedHashes.size, 1);
  assert.equal(persistedStore(backing, actionKey).get(), undefined);
});

test('txExpired and sendWithRecovery allow a new tx ONLY after maxTime or maxLedger has passed', async () => {
  // Boundary checks
  assert.equal(txExpired({ hash: 'h', maxTime: 1000 }, { latestLedgerCloseTime: 1000 }), false);
  assert.equal(txExpired({ hash: 'h', maxTime: 1000 }, { latestLedgerCloseTime: 1001 }), true);
  assert.equal(txExpired({ hash: 'h', maxTime: 1000 }, { latestLedgerCloseTime: '1001' }), true);
  assert.equal(txExpired({ hash: 'h', maxLedger: 500 }, { latestLedger: 499 }), false);
  assert.equal(txExpired({ hash: 'h', maxLedger: 500 }, { latestLedger: 500 }), true);
  assert.equal(txExpired({ hash: 'h' }, { latestLedger: 999999, latestLedgerCloseTime: 9999999999 }), false);

  // 1) timeBounds.maxTime expiry
  const backing = { json: null as string | null };
  const slot = persistedStore(backing, 'order:9:confirm');
  slot.set({ hash: 'tx-old-time', maxTime: 1000 });

  let submits = 0;
  // Not expired yet (closeTime === maxTime): MUST NOT send a new tx
  await assert.rejects(
    sendWithRecovery({
      pending: slot,
      submit: async () => { submits++; return 'should-not-run'; },
      check: async () => ({ status: 'NOT_FOUND', latestLedgerCloseTime: 1000 }),
      waits: [0],
      pollWaits: [0],
    }),
    (e: unknown) => e instanceof PendingTransactionError && e.hash === 'tx-old-time',
  );
  assert.equal(submits, 0);
  assert.equal(slot.get()?.hash, 'tx-old-time');

  // Now closeTime > maxTime: expired -> clears old pending and allows fresh tx
  const fresh = await sendWithRecovery({
    pending: slot,
    submit: async (recordPending) => {
      submits++;
      recordPending({ hash: 'tx-fresh-after-time', maxTime: 2000 });
      return 'fresh-ok';
    },
    check: async () => ({ status: 'NOT_FOUND', latestLedgerCloseTime: 1001 }),
    waits: [0],
    pollWaits: [0],
  });
  assert.equal(fresh, 'fresh-ok');
  assert.equal(submits, 1);
  assert.equal(slot.get(), undefined);

  // 2) ledgerBounds.maxLedger expiry
  const ledgerSlot = persistedStore(backing, 'order:10:challenge');
  ledgerSlot.set({ hash: 'tx-old-ledger', maxLedger: 500 });
  let ledgerSubmits = 0;
  const freshLedger = await sendWithRecovery({
    pending: ledgerSlot,
    submit: async (recordPending) => {
      ledgerSubmits++;
      recordPending({ hash: 'tx-fresh-after-ledger', maxLedger: 600 });
      return 'fresh-ledger-ok';
    },
    check: async () => ({ status: 'NOT_FOUND', latestLedger: 500 }),
    waits: [0],
    pollWaits: [0],
  });
  assert.equal(freshLedger, 'fresh-ledger-ok');
  assert.equal(ledgerSubmits, 1);
  assert.equal(ledgerSlot.get(), undefined);
});
