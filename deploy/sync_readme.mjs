// Syncs the marked testnet deployment blocks in README.md from deploy/testnet.json.
// Run after deploy/run.mjs + deploy/report.mjs so README.md stays aligned with deploy/testnet.json.
import fs from 'node:fs';

const testnetPath = new URL('./testnet.json', import.meta.url);
const readmePath = new URL('../README.md', import.meta.url);

const data = JSON.parse(fs.readFileSync(testnetPath, 'utf8'));
const contracts = data.contracts ?? {};
const rows = [
  ['PoW Engine', 'engine'],
  ['RSA verifier', 'verifier'],
  ['PoW Escrow', 'escrow'],
  ['PoW Mint', 'mint'],
];
for (const [, key] of rows) {
  if (!/^C[A-Z2-7]{55}$/.test(contracts[key] ?? '')) {
    throw new Error(`deploy/testnet.json: missing or invalid contracts.${key}`);
  }
}

const byOrder = new Map((data.flows ?? []).filter((f) => f.order_id != null).map((f) => [f.order_id, f]));
const flowOf = (id) => {
  const f = byOrder.get(id);
  if (!f) throw new Error(`deploy/testnet.json: missing flow for order_id ${id}`);
  return f;
};
const stepCpu = (flow, fn) => {
  const s = (flow.steps ?? []).find((x) => x.fn === fn && x.ok && typeof x.cpu_instructions === 'number');
  if (!s) throw new Error(`deploy/testnet.json: missing ok ${fn} step in order ${flow.order_id}`);
  return s.cpu_instructions;
};
const totalCpu = (flow) => (flow.steps ?? []).reduce((acc, s) => acc + (typeof s.cpu_instructions === 'number' ? s.cpu_instructions : 0), 0);
const anchor = (flow) => `${flow.name}${flow.final_status ? ` → **${flow.final_status}**` : ''}`
  .toLowerCase()
  .replace(/[^\w\- ]/g, '')
  .trim()
  .replace(/ /g, '-');

const optFlow = flowOf(1);
const speiFlow = flowOf(2);
const ukFlow = flowOf(4);

const optFinalize = stepCpu(optFlow, 'finalize');
const speiProve = stepCpu(speiFlow, 'prove');
const ukProve = stepCpu(ukFlow, 'prove');
const optTotal = totalCpu(optFlow);
const speiTotal = totalCpu(speiFlow);

const callRatio = Math.round(speiProve / optFinalize);
const orderRatio = (speiTotal / optTotal).toFixed(1);
const fmtM = (n, d = 1) => `${(n / 1e6).toFixed(d)}M`;

const costBlock = [
  `**Cost, measured on testnet:** proving a SPEI dispute cost 0.011 XLM and`,
  `[${fmtM(speiProve)} CPU](deploy/TESTNET.md#${anchor(speiFlow)})—about`,
  `${callRatio}× the [${fmtM(optFinalize, 2)} CPU](deploy/TESTNET.md#${anchor(optFlow)})`,
  `of an undisputed \`finalize\` (${orderRatio}× across the whole order, ${fmtM(speiTotal)} vs ${fmtM(optTotal)}). A UK dispute took`,
  `[${fmtM(ukProve)} CPU](deploy/TESTNET.md#${anchor(ukFlow)}),`,
  `because the contract also reads the bank's JSON.`,
].join('\n');

const explorer = 'https://stellar.expert/explorer/testnet/contract';
const contractsBlock = [
  '| Contract | Address |',
  '|---|---|',
  ...rows.map(([label, key]) => `| ${label} | [\`${contracts[key]}\`](${explorer}/${contracts[key]}) |`),
].join('\n');

function replaceBlock(doc, name, body, eol) {
  const start = `<!-- testnet:${name}:start -->`;
  const end = `<!-- testnet:${name}:end -->`;
  const pattern = new RegExp(`${start}[\\s\\S]*?${end}`);
  if (!pattern.test(doc)) {
    throw new Error(`README.md: missing ${start} ... ${end} markers`);
  }
  const normalized = body.replace(/\r?\n/g, eol);
  return doc.replace(pattern, `${start}${eol}${normalized}${eol}${end}`);
}

const original = fs.readFileSync(readmePath, 'utf8');
const eol = original.includes('\r\n') ? '\r\n' : '\n';
let updated = replaceBlock(original, 'cost', costBlock, eol);
updated = replaceBlock(updated, 'contracts', contractsBlock, eol);

if (updated !== original) {
  fs.writeFileSync(readmePath, updated, 'utf8');
  console.log('README.md updated from deploy/testnet.json');
} else {
  console.log('README.md already up to date with deploy/testnet.json');
}
