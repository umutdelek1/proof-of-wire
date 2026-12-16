// Stands in for the Varial (formerly Freighter) extension: it answers the same window
// messages the real one does and signs with a throwaway key, so the real wallet code runs.
import type { Page } from '@playwright/test';
import { Keypair, TransactionBuilder } from '@stellar/stellar-sdk';

const PASS = 'Test SDF Network ; September 2015';
export async function installFakeVarial(page: Page, network = PASS) {
  const kp = Keypair.random();
  const signed: string[] = [];
  await page.exposeFunction('__fakeSign', (xdr: string) => {
    const tx = TransactionBuilder.fromXDR(xdr, PASS);
    tx.sign(kp);
    signed.push(xdr);
    return tx.toXDR();
  });
  await page.addInitScript(({ publicKey, network }) => {
    addEventListener('message', async (e) => {
      const d = e.data;
      if (d?.source !== 'FREIGHTER_EXTERNAL_MSG_REQUEST') return;
      const reply: Record<string, unknown> = {
        REQUEST_CONNECTION_STATUS: { isConnected: true }, REQUEST_ALLOWED_STATUS: { isAllowed: true },
        REQUEST_ACCESS: { publicKey }, REQUEST_PUBLIC_KEY: { publicKey },
        REQUEST_NETWORK_DETAILS: { networkDetails: { network: 'TESTNET', networkName: 'Test Net', networkUrl: '', networkPassphrase: network } },
        SUBMIT_TRANSACTION: d.type === 'SUBMIT_TRANSACTION' ? { signedTransaction: await (window as any).__fakeSign(d.transactionXdr), signerAddress: publicKey } : {},
      };
      postMessage({ source: 'FREIGHTER_EXTERNAL_MSG_RESPONSE', messagedId: d.messageId, ...(reply[d.type] as object) }, location.origin);
    });
  }, { publicKey: kp.publicKey(), network });
  return { address: kp.publicKey(), signed };
}
