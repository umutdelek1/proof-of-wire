export async function sendWithProgress(tx, fn, checkpoint) {
  await tx.sign();
  // Keep the hash before the RPC call. A transport error can leave submission uncertain.
  checkpoint({ stage: 'signed-for-submission', fn, tx: Buffer.from(tx.signed.hash()).toString('hex') });
  return tx.send({
    onSubmitted: ({ hash }) => checkpoint({ stage: 'submitted', fn, tx: hash }),
  });
}
