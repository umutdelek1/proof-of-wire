// One action at a time: which one is running, and what went wrong with the last one.
import { explain } from './chain.ts';
import { refresh } from './store.ts';
import { notice } from './ui.ts';

export const job: { busy?: string; error?: string } = {};
export async function run(label: string, f: () => Promise<unknown>) {
  if (job.busy) return;
  job.busy = label; job.error = undefined;
  refresh();
  try { await f(); } catch (e) { console.error(e); job.error = explain(e); }
  job.busy = undefined;
  refresh();
}
export const feedback = () => (job.error ? notice('refused', job.error) : job.busy ? notice('', `${job.busy}…`) : '');
