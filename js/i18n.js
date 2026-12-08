// Sprache der Oberfläche (Englisch oder Deutsch).
//
// Die Texte im Code sind deutsch und dienen zugleich als Schlüssel: t('Zug beenden')
// liefert auf Englisch den Eintrag aus i18n-en.js, auf Deutsch den Text selbst.
// Platzhalter stehen in geschweiften Klammern: t('Runde {n}', { n: 3 }).
// Fertig zusammengesetzte deutsche Texte (z. B. Gründe aus rules.js oder
// Fehlermeldungen des Servers) werden über Muster erkannt: Der Eintrag
// 'Erst ab Runde {n} wieder möglich' übersetzt auch „Erst ab Runde 7 wieder möglich“.
//
// Wichtig für Online-Partien: Übersetzt wird nur bei der Anzeige. Spielstand,
// Zugprotokoll und alles, was an den Server geht, enthalten nur IDs.

import { EN } from './i18n-en.js';

const KEY = 'pb_lang';
export const LANGS = ['en', 'de'];

function stored() {
  try {
    const v = globalThis.localStorage && globalThis.localStorage.getItem(KEY);
    return LANGS.includes(v) ? v : null;
  } catch (e) {
    return null;
  }
}

let lang = stored() || 'en';
const listeners = [];

export function getLang() {
  return lang;
}

// Sprache wechseln; `persist` merkt die Wahl im Browser.
export function setLang(l, persist = true) {
  if (!LANGS.includes(l)) return;
  lang = l;
  cache.clear();
  if (persist) {
    try { globalThis.localStorage && globalThis.localStorage.setItem(KEY, l); } catch (e) { /* ohne Browserspeicher */ }
  }
  if (typeof document !== 'undefined') document.documentElement.lang = l;
  for (const f of listeners) f(l);
}

export function onLangChange(f) {
  listeners.push(f);
}

const fill = (s, p) => (p ? String(s).replace(/\{(\w+)\}/g, (m, k) => (Object.hasOwn(p, k) ? String(p[k]) : m)) : String(s));
const norm = s => String(s).replace(/\s+/g, ' ').trim();
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Muster aus den Einträgen mit Platzhaltern (einmal beim ersten Gebrauch).
let patterns = null;
function compile() {
  patterns = [];
  for (const key of Object.keys(EN)) {
    if (!/\{\w+\}/.test(key)) continue;
    const names = [];
    const src = key.split(/\{(\w+)\}/).map((part, i) => (i % 2 ? (names.push(part), '([\\s\\S]+?)') : escRe(part))).join('');
    patterns.push({ re: new RegExp('^' + src + '$'), names, key });
  }
  // Längere (genauere) Muster zuerst.
  patterns.sort((a, b) => b.key.replace(/\{\w+\}/g, '').length - a.key.replace(/\{\w+\}/g, '').length);
}

const cache = new Map();

function lookup(key) {
  if (Object.hasOwn(EN, key)) return { v: EN[key], params: null };
  const n = norm(key);
  if (n !== key && Object.hasOwn(EN, n)) return { v: EN[n], params: null };
  if (!patterns) compile();
  for (const p of patterns) {
    const m = p.re.exec(key);
    if (!m) continue;
    const params = {};
    // Eingesetzte Teile (Namen, Gründe) ebenfalls übersetzen.
    p.names.forEach((name, i) => { params[name] = translate(m[i + 1]); });
    return { v: EN[p.key], params };
  }
  return null;
}

function translate(key) {
  if (lang === 'de' || key === '') return key;
  if (cache.has(key)) return cache.get(key);
  const hit = lookup(key);
  let out = key;
  if (hit) out = typeof hit.v === 'function' ? hit.v(hit.params || {}) : fill(hit.v, hit.params);
  if (cache.size > 5000) cache.clear();
  cache.set(key, out);
  return out;
}

// Text übersetzen. Ohne Übersetzung bleibt der deutsche Text stehen (nie ein
// roher Schlüssel, nie ein Fehler).
export function t(key, params) {
  if (key == null) return '';
  const s = String(key);
  if (!params) return translate(s);
  if (lang === 'de') return fill(s, params);
  const v = Object.hasOwn(EN, s) ? EN[s] : undefined;
  if (v === undefined) return fill(s, params);
  return typeof v === 'function' ? v(params) : fill(v, params);
}

// Spieldaten (config.js u. a.): Felder wie `name` oder `desc` werden zu
// Gettern, die in der gewählten Sprache antworten. Die deutschen Werte bleiben
// die Quelle (siehe scripts/gen-wiki.mjs).
export function localize(table, fields) {
  for (const entry of Object.values(table)) {
    if (!entry || typeof entry !== 'object') continue;
    for (const f of fields) {
      if (!Object.hasOwn(entry, f)) continue;
      const de = entry[f];
      if (typeof de === 'string') {
        Object.defineProperty(entry, f, { get: () => t(de), enumerable: true, configurable: true });
      } else if (Array.isArray(de)) {
        Object.defineProperty(entry, f, { get: () => de.map(x => t(x)), enumerable: true, configurable: true });
      }
    }
  }
  return table;
}

// Feste Texte in index.html: Elemente mit `data-i18n` (Inhalt) und
// `data-i18n-attr="title,aria-label"` (Attribute). Der deutsche Originaltext
// wird beim ersten Mal gemerkt und ist der Schlüssel.
const originals = new WeakMap();
export function applyI18n(root = typeof document !== 'undefined' ? document : null) {
  if (!root) return;
  for (const el of root.querySelectorAll('[data-i18n], [data-i18n-attr]')) {
    let o = originals.get(el);
    if (!o) {
      o = { html: el.hasAttribute('data-i18n') ? norm(el.innerHTML) : null, attrs: {} };
      for (const a of (el.getAttribute('data-i18n-attr') || '').split(',').map(s => s.trim()).filter(Boolean)) {
        if (el.hasAttribute(a)) o.attrs[a] = el.getAttribute(a);
      }
      originals.set(el, o);
    }
    if (o.html != null) el.innerHTML = translate(o.html);
    for (const [a, v] of Object.entries(o.attrs)) el.setAttribute(a, translate(v));
  }
}

// Zahl mit Komma (Deutsch) oder Punkt (Englisch).
export function decimal(n) {
  return lang === 'de' ? String(n).replace('.', ',') : String(n);
}
