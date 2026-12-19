// A dropped request is asked again; an answer from the network never is.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { Account, BASE_FEE, Keypair, Networks, Operation, SorobanDataBuilder, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { AssembledTransaction, basicNodeSigner } from '@stellar/stellar-sdk/contract';
import { createIntentJournal, INTENT_PREFIX } from '../src/intent.ts';
import { memoryStorage } from './memory-storage.ts';
import {
  PENDING_TX_MESSAGE,
  again,
  late,
  lost,
  patient,
  txHashOf,
} from '../src/patient.ts';

const none = [0, 0, 0];
const fails = (n: number, e: unknown, then: unknown) => { let i = 0; return async () => { if (i++ < n) throw e; return then; }; };
const server = (o: Record<string, unknown>) => patient({ getAccount: async () => 1, getLatestLedger: async () => 1, getLedgerEntries: async () => 1, getTransaction: async () => 1, simulateTransaction: async () => 1, sendTransaction: async () => 1, ...o } as never, none) as Record<string, (...a: unknown[]) => Promise<{ status: string; hash?: string }>>;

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

test('end-to-end SDK + patient RPC + intent journal: lost first send -> retry ERROR -> lagging NOT_FOUND -> SUCCESS sends only ONE hash', async () => {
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
    const storage = memoryStorage();
    const signer = basicNodeSigner(kp, Networks.TESTNET);
    let submits = 0;
    const journal = createIntentJournal({
      storage: () => storage,
      waits: [0, 0, 0],
      check: async (hash) => {
        const r = await rpcServer.getTransaction(hash);
        return { ...r, receipt: r.status === 'SUCCESS' ? { valueXdr: r.returnValue?.toXDR('base64') } : undefined };
      },
      submit: async (envelope) => { await rpcServer.sendTransaction(TransactionBuilder.fromXDR(envelope, Networks.TESTNET)); },
      finish: async (_, receipt) => scValToNative(xdr.ScVal.fromXDR(receipt.valueXdr!, 'base64')),
    });
    const sent = await journal.run('order:42:take', () => ({ kind: 'take' }), async () => {
      submits++;
      const tx = await AssembledTransaction.build<bigint>({
        contractId, method: 'take', args: [], rpcUrl, allowHttp: true, networkPassphrase: Networks.TESTNET,
        publicKey: kp.publicKey(), signTransaction: signer.signTransaction, server: rpcServer,
        fee: BASE_FEE, timeoutInSeconds: 5, parseResultXdr: (v) => scValToNative(v) as bigint,
      });
      await tx.sign();
      return { tx: tx.signed!, sentAfter: nowSec };
    }, { failed: () => new Error('failed') });

    assert.equal(submits, 1, 'must never build or submit a second transaction');
    assert.equal(sendCalls, 2, 'patient retried the exact same signed tx once after 503');
    assert.equal(submittedHashes.size, 1, 'ONLY ONE distinct transaction hash reached RPC');
    assert.equal(getTxCalls, 3, 'NOT_FOUND (patient) -> NOT_FOUND (lagging) -> SUCCESS');
    assert.equal(sent, 42n);
    assert.equal(storage.getItem(INTENT_PREFIX + 'order:42:take'), null);
  } finally {
    rpcHttp.closeAllConnections();
    rpcHttp.close();
  }
});
