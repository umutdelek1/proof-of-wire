// English and Spanish. The English sentence is the key, so the code reads normally and a missing
// translation shows English instead of a broken label. test/i18n.test.ts fails if one is missing.
import { es } from './es.ts';
import { parseQueryParams } from './safety.ts';
import { state } from './store.ts';

export type Lang = 'en' | 'es';
const asked = typeof location !== 'undefined' ? parseQueryParams(location.search).get('lang') : undefined;
if (asked === 'en' || asked === 'es') state.lang = asked;
/** What the reader chose, else what the browser speaks. */
export const lang = (): Lang => state.lang ?? (typeof navigator !== 'undefined' && /^es\b/i.test(navigator.language) ? 'es' : 'en');

const find = (text: string) => (lang() === 'es' && Object.hasOwn(es, text) ? es[text] : text);
const HOLE = /\{(\w+)\}/;
/** Translate. `{name}` in the text is replaced by vars.name. */
export const t = (text: string, vars: Record<string, string | number> = {}) => find(text).replace(/\{(\w+)\}/g, (_, k) => String(vars[k]));
/** The same for a sentence with markup in it: returns the parts for lit-html. */
export const th = (text: string, vars: Record<string, unknown>) => find(text).split(HOLE).map((part, i) => (i % 2 ? vars[part] : part));
/** Marks a sentence kept in a table, to be translated with t() where it is shown. */
export const m = <T extends string>(text: T) => text;
