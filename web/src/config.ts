import deployment from '../../deploy/testnet.json';
import receiptDeployments from '../../deploy/receipt-deployments.json' with { type: 'json' };
import gbPem from '../../deploy/demo-bank/gb-demo-bank.pem?raw';
import mxPem from '../../deploy/demo-bank/mx-demo-banxico.pem?raw';
import roguePem from '../../deploy/demo-bank/rogue-unregistered.pem?raw';
import { importBankKey, type BankKey } from './bank.ts';
import { m } from './i18n.ts';

export { deployment };
export const KNOWN_USDC = deployment.contracts.usdc_sac;
export function priorReceiptDeployment(escrow: string): { escrow: string; token: string; settlements: Record<string, string> } | undefined {
  if (receiptDeployments.version !== 1 || receiptDeployments.network !== deployment.network) return;
  return receiptDeployments.deployments.find((entry) => entry.escrow === escrow);
}
export const RPC_URL = deployment.rpc;
export const HORIZON_URL = 'https://horizon-testnet.stellar.org';
export const FRIENDBOT_URL = 'https://friendbot.stellar.org';
export const PASSPHRASE = 'Test SDF Network ; September 2015';
export const EXPLORER = 'https://stellar.expert/explorer/testnet';
/** Full-history archive the receipt reads once Stellar RPC no longer keeps a transaction. */
export const EXPLORER_API = 'https://api.stellar.expert/explorer/testnet';
export const REPO = 'https://github.com/umutdelek1/proof-of-wire';

export const WINDOW = Number(deployment.escrow_params.window);
export const REVEAL = Number(deployment.escrow_params.reveal);
export const BUYER_BOND_BPS = BigInt(deployment.escrow_params.buyer_bond_bps);
export const CHALLENGE_BOND_BPS = BigInt(deployment.escrow_params.challenge_bond_bps);

/** The demo bank keys. Throwaway test keys, public on purpose (see deploy/README.md). */
let keys: Promise<{ mx: BankKey; uk: BankKey; rogue: BankKey }> | undefined;
export const bankKeys = () => (keys ??= (async () => ({
  mx: await importBankKey(mxPem), uk: await importBankKey(gbPem), rogue: await importBankKey(roguePem),
}))());

export { roguePem };

export type Rail = 0 | 1;
/** Synthetic accounts, the same ones deploy/run.mjs uses. */
export const RAILS = {
  0: {
    code: 'MX', name: 'SPEI · Banxico CEP', short: 'SPEI', fiat: 'MXN', scheme: 'RS512', keyId: deployment.keys.mx_demo_banxico.key_id,
    issuer: m('Receiving bank'), doc: m('SPEI receipt (CEP)'), seller: '012180000000000111', buyer: '646180000000000222',
    third: '646180000000000999', defaultFiat: '1500.00',
  },
  1: {
    code: 'UK', name: 'Faster Payments · Open Banking', short: 'Faster Payments', fiat: 'GBP', scheme: 'PS256', keyId: deployment.keys.gb_demo_bank.key_id,
    issuer: m('UK bank'), doc: m('Open Banking payment'), seller: 'UK.OBIE.SortCodeAccountNumber:40400411223344',
    buyer: 'UK.OBIE.SortCodeAccountNumber:20203099887766', third: 'UK.OBIE.SortCodeAccountNumber:20203011110000', defaultFiat: '250.00',
  },
} as const;

export const ERROR_TEXT: Record<string, string> = {
  WrongState: m('This step is not possible in the order’s current state'),
  UnknownBankKey: m('The signing key is not registered for this bank'),
  BankKeyNotActive: m('The bank key is registered but not active yet'),
  BadSignature: m('Not signed by a registered bank key'),
  Malformed: m('The document is not in the bank’s format'),
  WrongBeneficiary: m('Paid to an account that is not the seller’s'),
  WrongAmount: m('The amount paid is not the amount agreed'),
  MissingReference: m('The payment must name this, and nothing else'),
  PaymentBeforeTake: m('Paid before the order was taken'),
  PaymentTooLate: m('Paid after the deadline'),
  TokenInsufficientBalance: m('The token balance or account limit does not allow this transfer'),
  TokenNotAuthorized: m('An account is not authorized to hold this token'),
  TooEarly: m('The window is still open'),
  TooLate: m('The window has closed'),
  HashMismatch: m('Not the document the buyer claimed with'),
  WrongPayer: m('Paid from an account that is not the buyer’s'),
  NotSettled: m('The bank has not settled this payment'),
  CepAlreadyUsed: m('This receipt was already used once'),
  CapExceeded: m('Over today’s minting cap'),
  BondTooSmall: m('The bond would not cover this'),
  Halted: m('Minting is halted after a default'),
  NoticeNotOver: m('A withdrawal must be announced more than a week ahead'),
  NothingOwed: m('There is no pending balance to withdraw'),
};
