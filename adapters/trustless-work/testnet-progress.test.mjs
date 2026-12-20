import assert from 'node:assert/strict';
import test from 'node:test';
import { sendWithProgress } from './testnet-progress.mjs';

const HASH = Uint8Array.from({ length: 32 }, (_, i) => i);
const HEX = Buffer.from(HASH).toString('hex');

function fakeTx(send) {
  return {
    signed: undefined,
    async sign() { this.signed = { hash: () => HASH }; },
    send,
  };
}

test('the signed hash is recorded before the RPC call, then acknowledgement', async () => {
  const log = [];
  const tx = fakeTx(async (watcher) => {
    assert.deepEqual(log, [{ stage: 'signed-for-submission', fn: 'record', tx: HEX }]);
    watcher.onSubmitted({ hash: HEX, status: 'PENDING' });
    return { sendTransactionResponse: { hash: HEX } };
  });
  const sent = await sendWithProgress(tx, 'record', (e) => log.push(e));
  assert.equal(sent.sendTransactionResponse.hash, HEX);
  assert.deepEqual(log, [
    { stage: 'signed-for-submission', fn: 'record', tx: HEX },
    { stage: 'submitted', fn: 'record', tx: HEX },
  ]);
});

test('a transport failure after signing still leaves the hash to look up', async () => {
  const log = [];
  const tx = fakeTx(async () => { throw new Error('socket hang up'); });
  await assert.rejects(sendWithProgress(tx, 'retry_payout', (e) => log.push(e)), /socket hang up/);
  assert.deepEqual(log, [{ stage: 'signed-for-submission', fn: 'retry_payout', tx: HEX }]);
});

test('a confirmation timeout after acknowledgement keeps both entries', async () => {
  const log = [];
  const tx = fakeTx(async (watcher) => {
    watcher.onSubmitted({ hash: HEX });
    throw new Error('Waited 30 seconds for transaction to complete');
  });
  await assert.rejects(sendWithProgress(tx, 'fund', (e) => log.push(e)), /Waited 30 seconds/);
  assert.deepEqual(log.map((e) => e.stage), ['signed-for-submission', 'submitted']);
});

test('a signing failure records nothing', async () => {
  const log = [];
  const tx = { async sign() { throw new Error('missing signer'); }, send: () => assert.fail('must not send') };
  await assert.rejects(sendWithProgress(tx, 'fund', (e) => log.push(e)), /missing signer/);
  assert.deepEqual(log, []);
});
