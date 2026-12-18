// Films the live demo for the video: one mp4 and one list of marks per scene.
// node film/film.mjs [scene …]   BASE_URL, CHROME and OUT may be set.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, expect as plain } from '@playwright/test';

const expect = plain.configure({ timeout: 120_000 }); // testnet is slow now and then

const BASE = process.env.BASE_URL ?? 'https://proof-of-wire.vercel.app/';
const OUT = process.env.OUT ?? 'film/out';
const W = 1536, H = 768, DPR = 1.25; // 1920 x 960, with room for the captions below
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A pointer that people can follow, and a ring where it clicks. */
const pointer = () => {
  const add = () => {
    if (document.getElementById('film-pointer')) return;
    const p = document.createElement('div');
    p.id = 'film-pointer';
    p.innerHTML = '<svg width="26" height="30" viewBox="0 0 26 30"><path d="M3 2l19 14-9 1.5L8.500 27z" fill="#111" stroke="#fff" stroke-width="2.200" stroke-linejoin="round"/></svg>';
    p.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;pointer-events:none;transform:translate(-60px,-60px)';
    document.documentElement.append(p);
    addEventListener('mousemove', (e) => { p.style.transform = `translate(${e.clientX - 3}px,${e.clientY - 2}px)`; }, true);
    addEventListener('mousedown', (e) => {
      const r = document.createElement('div');
      r.style.cssText = `position:fixed;left:${e.clientX - 22}px;top:${e.clientY - 22}px;width:44px;height:44px;border-radius:50%;border:3px solid #fdda24;box-shadow:0 0 0 1px #0008;z-index:99998;pointer-events:none`;
      document.documentElement.append(r);
      r.animate([{ transform: 'scale(.4)', opacity: 1 }, { transform: 'scale(1.3)', opacity: 0 }], { duration: 500 }).onfinish = () => r.remove();
    }, true);
  };
  if (document.documentElement) add(); else addEventListener('DOMContentLoaded', add);
  addEventListener('DOMContentLoaded', add);
};

// The flag, not deviceScaleFactor: only then are the filmed frames at full resolution.
// How much of the window is page differs between builds of Chromium, so it is measured first.
async function launch(height) {
  const args = [`--force-device-scale-factor=${DPR}`, `--window-size=${W},${height}`, '--hide-scrollbars', '--no-sandbox'];
  const b = await chromium.launch({ args, ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}) });
  const context = await b.newContext({ viewport: null, locale: 'en-US' });
  return { b, context, inner: await (await context.newPage()).evaluate(() => innerHeight) };
}
let { b: browser, context, inner } = await launch(H);
if (inner !== H) { await browser.close(); ({ b: browser, context, inner } = await launch(2 * H - inner)); }
await context.addInitScript(pointer);
const page = context.pages()[0];
page.setDefaultTimeout(150_000);
console.log('window', await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]));
const cdp = await context.newCDPSession(page);
let at = { x: W * 0.6, y: H * 0.6 }, rec = null;

cdp.on('Page.screencastFrame', (f) => {
  cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  if (!rec) return;
  const file = path.join(rec.dir, `${String(rec.frames.length).padStart(5, '0')}.jpg`);
  fs.writeFileSync(file, Buffer.from(f.data, 'base64'));
  rec.frames.push({ file, t: f.metadata.timestamp });
});

async function film(name, f) {
  rec = { dir: fs.mkdtempSync(path.join(OUT, `.${name}-`)), frames: [], marks: [], t0: Date.now() / 1000 };
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: W * DPR, maxHeight: H * DPR });
  const mark = (m) => { const t = Date.now() / 1000 - rec.t0; rec.marks.push([m, +t.toFixed(2)]); console.log(`  ${t.toFixed(1)}s ${m}`); };
  console.log(name);
  try { await f(mark); mark('end'); } catch (e) { await page.screenshot({ path: path.join(OUT, `${name}-failed.png`) }); throw e; }
  await cdp.send('Page.stopScreencast');
  const r = rec; rec = null;
  const end = r.marks.at(-1)[1], list = [];
  r.frames.forEach((x, i) => {
    const next = r.frames[i + 1]?.t ?? r.t0 + end;
    list.push(`file '${path.resolve(x.file)}'`, `duration ${Math.max(0.001, next - (i ? x.t : r.t0)).toFixed(4)}`);
  });
  list.push(`file '${path.resolve(r.frames.at(-1).file)}'`);
  fs.writeFileSync(path.join(r.dir, 'list.txt'), list.join('\n'));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', path.join(r.dir, 'list.txt'), '-vf', `scale=${W * DPR}:${H * DPR}:flags=lanczos,fps=30,format=yuv420p`,
    '-c:v', 'libx264', '-crf', '16', '-preset', 'veryfast', path.join(OUT, `${name}.mp4`)]);
  fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify({ frames: r.frames.length, marks: r.marks }));
  console.log(`  ${r.frames.length} frames in ${end}s`);
  fs.rmSync(r.dir, { recursive: true });
}

/** Move as a hand does: it starts and ends slowly. */
async function move(x, y, ms = 650) {
  const from = { ...at }, n = Math.max(8, Math.round(ms / 22));
  for (let i = 1; i <= n; i++) {
    const k = i / n, e = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
    await page.mouse.move(from.x + (x - from.x) * e, from.y + (y - from.y) * e);
    await sleep(ms / n * 0.6);
  }
  at = { x, y };
}
async function to(locator) {
  await locator.waitFor();
  await expect(locator).toBeEnabled();
  const seen = await locator.evaluate((e) => { const r = e.getBoundingClientRect(); return r.top > 80 && r.bottom < innerHeight - 30; });
  if (!seen) { await locator.evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'smooth' })); await sleep(900); }
  const b = await locator.boundingBox();
  await move(b.x + b.width * 0.55, b.y + b.height * 0.55);
}
async function click(locator) {
  await to(locator);
  await sleep(180);
  await page.mouse.down(); await sleep(70); await page.mouse.up();
}
const btn = (name) => page.getByRole('button', { name, exact: true });
const pill = (s) => expect(page.locator('main .pow-pill').first()).toHaveText(s);
const open = async (hash) => { await page.goto(`${BASE}?lang=en#${hash}`); await page.evaluate(() => document.fonts.ready); };
async function scroll(y, ms) {
  await page.evaluate(([y, ms]) => new Promise((done) => {
    const a = scrollY, t0 = performance.now();
    const step = (t) => { const k = Math.min(1, (t - t0) / ms), e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2; scrollTo({ top: a + (y - a) * e, behavior: 'instant' }); k < 1 ? requestAnimationFrame(step) : done(); };
    requestAnimationFrame(step);
  }), [y, ms]);
}

/** The accounts are made once, before the camera runs. */
async function warm() {
  await open('/new');
  await btn('Open order').click();
  await btn('Take order').waitFor();
}
async function order(mark, rail, scenario) {
  await sleep(900);
  if (rail === 'UK') { await click(page.getByText('UK · Faster Payments')); await sleep(500); }
  mark('open>'); await click(btn('Open order')); await btn('Take order').waitFor(); mark('open<');
  await sleep(1400);
  mark('take>'); await click(btn('Take order')); await pill('Taken');
  await expect(page.locator('.asked')).toContainText('The contract confirms this is the account'); mark('take<');
  await sleep(2200);
  if (scenario) { await click(page.getByText(scenario)); await sleep(700); }
  mark('pay>'); await click(btn(rail === 'UK' ? 'Pay by Faster Payments' : 'Pay by SPEI')); await btn('Claim').waitFor(); mark('pay<');
  await sleep(1800);
  mark('claim>'); await click(btn('Claim')); await pill('Claimed'); mark('claim<');
  await sleep(3200);
  mark('challenge>'); await click(btn('Challenge')); await pill('Challenged'); mark('challenge<');
  await sleep(1600);
}

const scenes = {
  async home() {
    await open('/');
    await film('home', async (mark) => { mark('start'); await sleep(27000); });
  },
  async spei() {
    await warm(); await open('/new'); await sleep(1200);
    await film('spei', async (mark) => {
      mark('start');
      await order(mark, 'MX');
      mark('forged>'); await click(btn('Try a forged signature')); await expect(page.locator('#checks')).toContainText('BadSignature'); mark('forged<');
      await sleep(5000);
      mark('prove>'); await click(btn('Prove payment')); await pill('Released'); mark('prove<');
      await sleep(6500);
    });
  },
  async uk() {
    await open('/new'); await sleep(1200);
    await film('uk', async (mark) => {
      mark('start');
      await order(mark, 'UK', 'Payment still pending');
      mark('prove>'); await click(btn('Prove payment')); await expect(page.locator('#checks')).toContainText('NotSettled'); mark('prove<');
      await sleep(6000);
    });
  },
  async mint() {
    await open('/mint');
    await btn('Launch a mint').click();
    await btn('Deposit by SPEI').waitFor({ timeout: 300_000 }); await sleep(1500);
    await film('mint', async (mark) => {
      mark('start'); await sleep(1500);
      mark('deposit>'); await click(btn('Deposit by SPEI')); await btn('Mint').waitFor(); mark('deposit<');
      await sleep(1500);
      mark('mint>'); await click(btn('Mint')); await expect(page.locator('.pow-stamp')).toHaveText('Minted'); await expect(page.locator('.figures').first()).toContainText('1,500.00wMXN'); mark('mint<');
      await sleep(3000);
      const tries = page.getByRole('button', { name: 'Try it' });
      for (const [i, error] of ['BadSignature', 'BadSignature', 'CepAlreadyUsed', 'NoticeNotOver'].entries()) {
        mark(`try${i}>`); await click(tries.nth(i)); await expect(page.locator('.attack').nth(i)).toContainText(error); mark(`try${i}<`);
        await sleep(900);
      }
      await sleep(3500);
    });
  },
  async evidence() {
    await open('/'); await sleep(1500);
    const y = await page.evaluate(() => document.querySelector('.night').getBoundingClientRect().top + scrollY - 40);
    await page.evaluate((y) => scrollTo({ top: y - 500, behavior: 'instant' }), y); await sleep(800);
    await film('evidence', async (mark) => { mark('start'); await sleep(400); await scroll(y, 1400); mark('there'); await sleep(13000); });
  },
  async build() {
    await open('/engine/build'); await sleep(2500);
    await film('build', async (mark) => { mark('start'); await sleep(9000); });
  },
};

const want = process.argv.slice(2);
for (const [name, f] of Object.entries(scenes)) if (!want.length || want.includes(name)) await f();
await browser.close();
