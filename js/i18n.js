// @ts-check
// Sprachen: Deutsch ist die Grundsprache, alle Texte im Code und in index.html
// stehen auf Deutsch. Für Englisch übersetzt dieses Modul anhand der Tabelle in
// js/lang/en.js, deren Schlüssel die deutschen Texte sind:
//   - t('Zug beenden') im Code liefert den Text in der gewählten Sprache,
//   - startDom() übersetzt die Seite und alles, was später ins DOM kommt
//     (Textknoten und die Attribute title, placeholder, aria-label).
// Platzhalter wie {n} oder {name} stehen in Schlüssel und Übersetzung; beim
// Übersetzen aus dem DOM werden die eingesetzten Werte selbst wieder übersetzt.
// Fehlt eine Übersetzung, bleibt der deutsche Text stehen.
// Spielregeln, KI und Spielstand arbeiten nur mit Kennungen, nie mit Texten:
// die Sprache ändert nichts an Partien, Bestenliste oder Online-Spielständen.

import EN from './lang/en.js';

const KEY = 'pb_lang';
// Browsersprache erst auswerten, wenn alles übersetzt ist; bis dahin Englisch
// nur über die Einstellung im Menü.
const AUTO = false;
/** @type {Record<string, string>} */
export const LANG_NAMES = { de: 'Deutsch', en: 'English' };

/** @returns {Storage | null} */
function store() {
  try { return globalThis.localStorage || null; } catch (e) { return null; }
}

/** Gewählte Sprache; ohne Wahl entscheidet die Browsersprache. */
export function detectLang() {
  let s = null;
  try { s = store()?.getItem(KEY); } catch (e) { s = null; }
  if (s === 'de' || s === 'en') return s;
  const nav = typeof navigator !== 'undefined' ? (navigator.languages && navigator.languages[0]) || navigator.language || '' : '';
  return !AUTO || !nav || /^de\b/i.test(nav) ? 'de' : 'en';
}

let lang = typeof document === 'undefined' ? 'de' : detectLang();

export const getLang = () => lang;

/** Nur für Tests: Sprache ohne Speichern umstellen. */
export function useLang(l) { lang = l === 'en' ? 'en' : 'de'; }

/** Sprache wählen, merken und die Seite neu laden (alles neu aufbauen). */
export function setLang(l) {
  try { store()?.setItem(KEY, l === 'en' ? 'en' : 'de'); } catch (e) { /* ohne Speicher nur diese Sitzung */ }
  lang = l === 'en' ? 'en' : 'de';
  if (typeof location !== 'undefined') location.reload();
}

// --- Tabelle vorbereiten ---------------------------------------------------------

/** @type {Map<string, string>} */
const exact = new Map();
/** @type {{ re: RegExp, names: string[], out: string }[]} */
const patterns = [];
// Diese Platzhalter passen nur auf Zahlen, alle anderen auf beliebigen Text.
const NUM = new Set(['n', 'm', 'k', 'x', 'y']);
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Ganze HTML-Absätze (Schlüssel mit Tags), z. B. die Anleitung. @type {Map<string, string>} */
const blocks = new Map();
for (const [de, en] of Object.entries(EN)) {
  if (de.includes('<')) { blocks.set(de, en); continue; }
  if (!/\{\w+\}/.test(de)) { exact.set(de, en); continue; }
  const names = [];
  const src = de.split(/(\{\w+\})/).map(part => {
    const m = part.match(/^\{(\w+)\}$/);
    if (!m) return esc(part);
    names.push(m[1]);
    return NUM.has(m[1]) ? '([-+−]?\\d+(?:[.,]\\d+)?)' : '(.+?)';
  }).join('');
  patterns.push({ re: new RegExp('^' + src + '$', 's'), names, out: en });
}

const fill = (s, vars) => vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s;

/**
 * Ganzen Text übersetzen (Leerraum am Rand bleibt erhalten).
 * @param {string} text
 * @returns {string | null} Übersetzung oder null, wenn keine bekannt ist
 */
export function translate(text) {
  const m = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
  if (!m || !m[2]) return null;
  const core = m[2];
  const hit = exact.get(core);
  if (hit != null) return m[1] + hit + m[3];
  // Weiche Trennstriche (Forschungsbaum) für die Suche entfernen.
  if (core.includes('\u00ad')) {
    const bare = core.replace(/\u00ad/g, '');
    const plain = translate(bare);
    // Gleich geblieben (Name in beiden Sprachen gleich): Trennstellen behalten.
    return plain == null || plain === bare ? null : m[1] + plain + m[3];
  }
  if (!/[A-Za-zÄÖÜäöüß]/.test(core)) return null;
  const whole = byPattern(core);
  if (whole != null) return m[1] + whole + m[3];
  const parts = bySplit(core);
  return parts == null ? null : m[1] + parts + m[3];
}

/** @param {string} core */
function byPattern(core) {
  for (const p of patterns) {
    const r = core.match(p.re);
    if (!r) continue;
    const vals = {};
    // Zahlen mit Dezimalpunkt statt -komma, Texte selbst wieder übersetzen.
    p.names.forEach((n, i) => { const v = r[i + 1]; vals[n] = NUM.has(n) ? v.replace(',', '.') : part(v) ?? v; });
    return fill(p.out, vals);
  }
  return null;
}

// Zusammengesetzte Anzeigen wie „Imperius: 9 Sterne, 1 Stadt, 2 Einheiten“
// oder „Kampf · Schritt 1 von 8“ Stück für Stück übersetzen. Gelingt das nicht
// für jedes Stück mit Buchstaben, bleibt der ganze Text deutsch.
const SEPS = [' · ', ' – ', ': ', ', '];

/** Text an `sep` teilen, aber nicht innerhalb von Klammern oder Anführungszeichen. */
function splitTop(text, sep) {
  const out = [];
  let depth = 0, start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(' || c === '„') depth++;
    else if ((c === ')' || c === '“') && depth > 0) depth--;
    else if (!depth && text.startsWith(sep, i)) { out.push(text.slice(start, i)); start = i + sep.length; i += sep.length - 1; }
  }
  out.push(text.slice(start));
  return out;
}

/** @param {string} core @returns {string | null} */
function bySplit(core) {
  for (const sep of SEPS) {
    const pieces = splitTop(core, sep);
    if (pieces.length < 2) continue;
    const out = [];
    for (const piece of pieces) {
      const tr = /[A-Za-zÄÖÜäöüß]/.test(piece) ? part(piece) : piece;
      if (tr == null) return null;
      out.push(tr);
    }
    return out.join(sep);
  }
  return null;
}

/** Teilstück übersetzen (ohne Leerraum am Rand). @param {string} text @returns {string | null} */
function part(text) {
  return exact.get(text) ?? byPattern(text) ?? bySplit(text);
}

/**
 * Text in der gewählten Sprache. Schlüssel ist der deutsche Text.
 * @param {string} de
 * @param {Record<string, string | number>} [vars]
 */
export function t(de, vars) {
  if (lang === 'en') {
    const en = EN[de];
    if (en != null) return fill(en, vars);
    if (vars) {
      const whole = translate(fill(de, vars));
      if (whole != null) return whole;
    }
  }
  return fill(de, vars);
}

/**
 * Fertigen deutschen Text (z. B. mit eingesetzten Zahlen) übersetzen, wo kein
 * DOM mitliest: Bild zum Teilen, Teilen-Text.
 * @param {string} text
 */
export const tx = text => (lang === 'en' ? translate(text) ?? text : text);

// --- DOM ------------------------------------------------------------------------

const ATTRS = ['title', 'placeholder', 'aria-label'];
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CANVAS', 'svg', 'CODE']);
/** Nicht übersetzte deutsche Texte (für Tests und zum Nachpflegen). */
export const missing = new Set();
if (typeof globalThis !== 'undefined') /** @type {any} */ (globalThis).__pbI18nMissing = missing;
const looksGerman = s => /[äöüÄÖÜß]|\b(der|die|das|und|oder|nicht|ist|sind|hat|wird|wurde|ein|eine|kein|keine|mit|für|auf|zu|von|im|den|dem|des|bis|nach|noch|schon|hier|du|dein|deine|frei|gesperrt|Runde|Runden|Stadt|Sterne|Stern|Einheit|Einheiten|Feld|Felder|Stufe|Leben|Zug|Gegner|Spieler|Punkte|Angriff|Verteidigung|Bewegung)\b/.test(s);

function skipped(el) {
  for (let e = el; e; e = e.parentElement) {
    if (SKIP.has(e.nodeName) || (e.hasAttribute && e.hasAttribute('data-no-i18n'))) return true;
  }
  return false;
}

// Von uns gesetzte Werte nicht noch einmal übersetzen (sonst Pingpong, falls
// eine Übersetzung zufällig wieder ein deutscher Schlüssel ist).
const done = new WeakMap();

function doText(node) {
  const v = node.nodeValue;
  if (!v || !v.trim() || done.get(node) === v) return;
  if (node.parentElement && skipped(node.parentElement)) return;
  const tr = translate(v);
  if (tr != null) { done.set(node, tr); if (tr !== v) node.nodeValue = tr; }
  else if (looksGerman(v)) missing.add(v.trim());
}

function doAttrs(el) {
  if (skipped(el)) return;
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (!v) continue;
    const tr = translate(v);
    if (tr != null) { if (tr !== v) el.setAttribute(a, tr); }
    else if (looksGerman(v)) missing.add(v.trim());
  }
}

// Absätze mit Hervorhebungen (<b>, <span> …) als Ganzes übersetzen, damit der
// Satzbau im Englischen stimmen kann. Eingesetzt wird nur HTML aus der eigenen
// Tabelle, und nur, wenn das deutsche HTML genau dem Schlüssel entspricht.
const INLINE = new Set(['B', 'I', 'EM', 'STRONG', 'SPAN', 'BR', 'A', 'KBD', 'SMALL']);
/** @param {Element} el */
function doBlock(el) {
  if (!blocks.size || !el.firstElementChild || skipped(el)) return;
  let text = false;
  for (const c of el.childNodes) {
    if (c.nodeType === 1 && !INLINE.has(c.nodeName)) return;
    if (c.nodeType === 3 && c.nodeValue.trim()) text = true;
  }
  if (!text) return;
  const en = blocks.get(el.innerHTML.replace(/\s+/g, ' ').trim());
  if (en != null) el.innerHTML = en;
}

function walk(root) {
  if (root.nodeType === 3) { doText(root); return; }
  if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
  if (root.nodeType === 1) { if (skipped(root)) return; doBlock(root); doAttrs(root); }
  const it = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n = it.nextNode(); n; n = it.nextNode()) {
    if (n.nodeType === 3) doText(n); else { doBlock(/** @type {Element} */ (n)); doAttrs(n); }
  }
}

let observer = null;

/** Seite übersetzen und neue Inhalte laufend mitübersetzen (nur Englisch). */
export function startDom(root = document.documentElement) {
  document.documentElement.lang = lang;
  if (lang === 'de' || observer) return;
  const title = translate(document.title);
  if (title) document.title = title;
  walk(root);
  observer = new MutationObserver(list => {
    for (const m of list) {
      if (m.type === 'characterData') doText(m.target);
      else if (m.type === 'attributes') doAttrs(m.target);
      else m.addedNodes.forEach(n => walk(n));
    }
  });
  observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
