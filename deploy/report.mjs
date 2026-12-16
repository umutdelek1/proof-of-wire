// Turns deploy/testnet.json into deploy/TESTNET.md (and the Actions job summary).
import fs from 'node:fs';
const t = JSON.parse(fs.readFileSync(new URL('./testnet.json', import.meta.url)));
const X = 'https://stellar.expert/explorer/testnet';
const short = (h) => (h ? `${h.slice(0, 8)}…` : '');
const L = ['# Proof of Wire on Stellar testnet', '',
  `Deployed and exercised by \`.github/workflows/testnet.yml\` at **${t.generated_at}**. Every row below is a real testnet transaction; click through to Stellar Expert.`,
  '', `> ${t.note}`, '', '## Contracts', '', '| contract | id |', '|---|---|'];
for (const [k, v] of Object.entries(t.contracts)) L.push(`| ${k} | [\`${v}\`](${X}/contract/${v}) |`);
L.push('', '## PoW Engine: one document per signature scheme, verified on testnet', '', '| document | verified | issuer | CPU instructions |', '|---|---|---|---|');
for (const s of t.engine_showcase) L.push(`| ${s.document} | ${s.verified ? 'yes' : 'no'} | ${s.issuer ?? ''} | ${s.cpu_instructions?.toLocaleString('en-US') ?? ''} |`);
L.push('', '## End-to-end flows');
for (const f of t.flows) {
  L.push('', `### ${f.name}${f.final_status ? ` → **${f.final_status}**` : ''}`, '', '| step | result | CPU | tx |', '|---|---|---|---|');
  for (const s of f.steps) {
    const res = s.ok ? (s.result === null ? 'ok' : `\`${JSON.stringify(s.result).slice(0, 40)}\``) : `refused: \`${s.error_name ?? '#' + s.contract_error}\` (expected)`;
    L.push(`| \`${s.fn}\` | ${res} | ${s.cpu_instructions?.toLocaleString('en-US') ?? ''} | ${s.tx ? `[${short(s.tx)}](${X}/tx/${s.tx})` : ''} |`);
  }
}
if (t.mint_stats) L.push('', `PoW Mint stats after the run (centavos): minted ${t.mint_stats.minted}, paid out ${t.mint_stats.paid_out}, open ${t.mint_stats.open}, defaulted ${t.mint_stats.defaulted}. wMXN issuer locked: ${t.wmxn_issuer_locked ? 'yes' : 'no'}.`);
if (t.error) L.push('', '## Error', '', '```', t.error.slice(0, 3000), '```');
const md = L.join('\n') + '\n';
fs.writeFileSync(new URL('./TESTNET.md', import.meta.url), md);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
