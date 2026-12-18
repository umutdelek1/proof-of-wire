// Wallet connection through Stellar Wallets Kit (Varial, formerly Freighter; xBull; Albedo).
// The kit is loaded on first use, so the demo opens fast for people without a wallet.
import { PASSPHRASE } from './config.ts';
import { refresh } from './store.ts';
import { t } from './i18n.ts';

export const wallet: { address?: string; name?: string; error?: string } = {};
type Kit = typeof import('@creit.tech/stellar-wallets-kit/sdk')['StellarWalletsKit'];
let kit: Promise<Kit> | undefined;

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
function theme() {
  return {
    'background': css('--surface-200'), 'background-secondary': css('--surface-100'), 'foreground-strong': css('--ink'),
    'foreground': css('--ink'), 'foreground-secondary': css('--ink-muted'), 'primary': css('--accent'), 'primary-foreground': css('--on-accent'),
    'transparent': 'rgba(0,0,0,0)', 'lighter': css('--surface-100'), 'light': css('--surface-300'), 'light-gray': css('--line'),
    'gray': css('--ink-muted'), 'danger': css('--refused'), 'border': css('--line'), 'shadow': css('--shadow-card'),
    'border-radius': '8px', 'font-family': '"IBM Plex Sans", system-ui, sans-serif',
  };
}

const load = () => (kit ??= (async () => {
  const [{ StellarWalletsKit }, { VarialModule }, { xBullModule }, { AlbedoModule }, { Networks }] = await Promise.all([
    import('@creit.tech/stellar-wallets-kit/sdk'),
    import('@creit.tech/stellar-wallets-kit/modules/varial'),
    import('@creit.tech/stellar-wallets-kit/modules/xbull'),
    import('@creit.tech/stellar-wallets-kit/modules/albedo'),
    import('@creit.tech/stellar-wallets-kit/types'),
  ]);
  StellarWalletsKit.init({ network: Networks.TESTNET, modules: [new VarialModule(), new xBullModule(), new AlbedoModule()] });
  return StellarWalletsKit;
})());

export async function connect() {
  wallet.error = undefined;
  refresh();
  const k = await load();
  k.setTheme(theme());
  const { address } = await k.authModal();
  // Albedo has no network to report; the others must be on testnet.
  const net = await k.getNetwork().catch(() => undefined);
  if (net?.networkPassphrase && net.networkPassphrase !== PASSPHRASE) {
    await k.disconnect().catch(() => {});
    throw new Error(t('Your wallet is on another network. Switch it to Testnet and connect again.'));
  }
  wallet.address = address;
  wallet.name = k.selectedModule.productName;
  refresh();
}

export async function disconnect() {
  await (await load()).disconnect().catch(() => {});
  wallet.address = wallet.name = undefined;
  refresh();
}

export async function signWithWallet(xdr: string, address: string): Promise<string> {
  const { signedTxXdr } = await (await load()).signTransaction(xdr, { networkPassphrase: PASSPHRASE, address });
  return signedTxXdr;
}
