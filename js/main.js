// @ts-check
import * as R from './rules.js';
import { hexDistance } from './hex.js';
import * as render from './render.js';
import * as ui from './ui.js';
import * as net from './net.js';
import { botStep, applyStep } from './ai.js';
import { sfx, isMuted, setMuted } from './sound.js';
import * as music from './music.js';
import { saveGame, loadGame, saveInfo, clearSave, validState } from './save.js';
import * as P from './profile.js';
import { shareResult } from './share.js';
import * as K from './campaign.js';
import * as T from './tutorial.js';
import * as AP from './admin-panel.js';
import * as L from './actionlog.js';
import { checkName } from './names.js';
import * as I18N from './i18n.js';
import { NAMES, UNITS, TECHS, IMPROVEMENTS, CITY_REWARDS, AI_LEVELS, PERSONAS } from './config.js';

const app = {
  mode: null,
  state: null,
  myRole: null,
  hasOpponent: true,
  gameId: null,
  sel: null,
  // Info-Menü einer gewählten Einheit offen? Einfaches Antippen wählt nur
  // aus (kleine Leiste); erneutes Antippen/Doppeltipp oder „Details“ öffnet.
  panelOpen: false,
  busy: false,
  online: false,
  // Online: Zeitpunkt des letzten gespeicherten Zuges (vom Server).
  lastMoveAt: null,
  // Wird bei jedem neuen/geladenen Spiel erhöht; eine noch laufende
  // KI-Schleife des alten Spiels erkennt daran, dass sie aufhören muss.
  gen: 0
};

// Einen Spielstand übernehmen und seine Kartengröße aktivieren.
function adopt(state) {
  app.state = state;
  if (state) R.useMap(state);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

function needName(state, player) {
  return R.tribeName(state, player) || NAMES[player];
}

function ctx() {
  return {
    mode: app.mode,
    myRole: app.myRole,
    actAs: app.mode === 'hotseat' ? (app.state ? app.state.turn : 'player_1') : (app.myRole || 'player_1'),
    viewer: viewer(),
    myTurn: myTurn(),
    rematch: !!app.rematchId
  };
}

function myTurn() {
  const st = app.state;
  if (!st || st.winner || app.busy) return false;
  if (app.mode === 'bot') return st.turn === 'player_1';
  if (app.mode === 'hotseat') return true;
  if (app.mode === 'online') return !!app.myRole && app.hasOpponent && st.turn === app.myRole && !R.isBot(st, app.myRole) && !st.abandoned;
  return false;
}

function statusText() {
  const st = app.state;
  if (!st) return 'Lade Spiel…';
  if (st.winner) {
    return st.endReason === 'score'
      ? `${needName(st, st.winner)} gewinnt nach Punkten.`
      : `${needName(st, st.winner)} hat alle Städte erobert und gewinnt.`;
  }
  if (app.mode === 'online') {
    if (st.abandoned) return 'Partie beendet: alle Menschen haben aufgegeben.';
    if (!app.myRole) return `Zuschauer · Am Zug: ${needName(st, st.turn)}`;
    if (R.isBot(st, app.myRole)) return `Dein Stamm wird von der KI gespielt · Am Zug: ${needName(st, st.turn)}`;
    if (!app.hasOpponent) return app.code
      ? `Warte auf Mitspieler (${app.seated || 1}/${app.humanSeats || 2} da) – Partie-Code ${app.code} oder Link im Menü teilen.`
      : `Warte auf Mitspieler (${app.seated || 1}/${app.humanSeats || 2} da) – teile den Link (im Menü auf „Link zum Spiel kopieren“).`;
    if (myTurn()) return `Du bist am Zug (${needName(st, app.myRole)})`;
    if (R.isBot(st, st.turn)) return `KI zieht (${needName(st, st.turn)}) …`;
    return `Gegner ist am Zug (${needName(st, st.turn)}${sinceText()})`;
  }
  if (app.mode === 'bot') return myTurn() ? 'Du bist am Zug' : 'Die KI denkt nach …';
  return `Am Zug: ${needName(st, st.turn)}`;
}

// „, seit 5 Std.“: wie lange der Gegner schon für seinen Zug braucht.
function sinceText() {
  const t = Date.parse(app.lastMoveAt || '');
  if (!t) return '';
  const h = Math.floor((Date.now() - t) / 3600000);
  if (h < 1) return '';
  return h < 48 ? `, seit ${h} Std.` : `, seit ${Math.floor(h / 24)} Tagen`;
}

function refresh() {
  if (!app.state) return;
  // Tipp der KI gilt nur für den Moment: außerhalb des eigenen Zugs schließen.
  if (!myTurn() || app.reviewing) ui.showCoach(null);
  ui.updateStrip(app.state, ctx());
  ui.setStatus(statusText());
  ui.setEndTurn(myTurn());
  const idle = myTurn() ? R.idleUnits(app.state, actAs()) : [];
  ui.setIdle(idle.length);
  render.setIdleMarkers(idle);
  warnThreats();
  music.setMood(musicMood());
  greetNewFaces();
  announceEliminations();
  announceMonuments();
  showNews();
  turnStartFeedback();
  missionTick();
  render.drawMinimap(app.state, viewer());
  updateSelection();
  tutorTick();
  tipTick();
  checkWinnerUI();
  AP.update();
}

// Zugbeginn: Einkommen über der Hauptstadt zeigen, Schonfrist ankündigen.
function turnStartFeedback() {
  if (!myTurn() || app.state.winner) return;
  const p = actAs(), st = app.state;
  const key = `${app.gen}:${st.round}:${p}`;
  if (app.turnGreeted === key) return;
  app.turnGreeted = key;
  const cities = R.citiesFor(st, p);
  const home = cities.find(c => c.isCapital) || cities[0];
  if (home && st.round > 1) render.floatAt(home.q, home.r, `+${R.incomeFor(st, p)}`, '#facc15');
  // Erster eigener Zug einer Partie: Hauptstadt und Stammesfarbe groß zeigen
  // (nicht im Tutorial, das führt selbst).
  if (home && st.round === 1 && !st.tutorial) {
    render.markStart(home.q, home.r, R.playerColor(st, p));
    ui.toast(I18N.t('Das bist du: {a}. Deine Hauptstadt ist markiert.', { a: needName(st, p) }), 'good');
  }
  // Endspurt im Perfektionsmodus: die letzten fünf Runden ansagen.
  if (st.turnLimit && !st.tutorial) {
    const left = st.turnLimit - st.round + 1;
    if (left === 5) ui.toast(I18N.t('Endspurt: noch {n} Runden. Danach zählt die Punktzahl.', { n: left }), 'warn');
    else if (left === 1) ui.toast(I18N.t('Letzte Runde! Hol dir jetzt noch Punkte.'), 'warn');
  }
  const grace = R.graceUntil(st);
  const bots = st.players.filter(o => R.isBot(st, o) && R.alive(st, o));
  if (!grace || !bots.some(o => R.graceProtects(st, o, p))) return;
  if (st.round === 1) ui.toast(`Schonfrist: Die KI greift dich bis Runde ${grace} nicht an – außer du greifst sie zuerst an. Nutze die Zeit zum Ausbauen!`, 'good');
  else if (st.round === grace) ui.toast('Letzte Runde der Schonfrist – ab der nächsten Runde kann die KI angreifen.', 'warn');
}

// Rundenbericht zu Beginn des eigenen Zuges: was dir passiert ist (gruppiert
// nach Gegner), was in der Welt geschah, und wie du dastehst.
function showNews() {
  if (!myTurn()) return;
  const st = app.state, p = actAs();
  const all = R.takeReport(st, p);
  const key = `${app.gen}:${st.round}:${p}`;
  if (app.reportShown === key) return;
  app.reportShown = key;
  if (st.round <= 1 || !R.alive(st, p)) return;
  const name = pl => needName(st, pl);
  const ACC = { archer: 'Bogenschützen', giant: 'Riesen' };
  const unitName = t => ACC[t] || UNITS[t].name;
  const mine = all.filter(e => e.victim === p);
  const sections = [];

  // Gegen dich: je Gegner zusammengefasst.
  const against = [];
  for (const e of mine.filter(e => e.kind === 'war')) against.push({ tone: 'bad', text: `${name(e.by)} hat dir den Krieg erklärt` });
  for (const e of mine.filter(e => e.kind === 'cityLost')) against.push({ tone: 'bad', text: `${name(e.by)} hat eine deiner Städte erobert`, q: e.q, r: e.r });
  const byFoe = new Map();
  for (const e of mine.filter(e => ['unitLost', 'hit', 'converted'].includes(e.kind))) {
    const f = byFoe.get(e.by) || { lost: [], conv: [], hits: 0, dmg: 0, at: null };
    if (e.kind === 'unitLost') f.lost.push(unitName(e.unit));
    else if (e.kind === 'converted') f.conv.push(unitName(e.unit));
    else { f.hits++; f.dmg += e.dmg || 0; }
    f.at = f.at || [e.q, e.r];
    byFoe.set(e.by, f);
  }
  for (const [foe, f] of byFoe) {
    const parts = [];
    if (f.lost.length) parts.push(`${f.lost.length === 1 ? 'eine Einheit' : f.lost.length + ' Einheiten'} besiegt (${f.lost.join(', ')})`);
    if (f.conv.length) parts.push(`${f.conv.join(', ')} bekehrt`);
    if (f.hits) parts.push(`${f.hits === 1 ? 'einmal' : f.hits + '-mal'} angegriffen (−${f.dmg} Leben)`);
    against.push({ tone: f.lost.length || f.conv.length ? 'bad' : 'warn', text: `${name(foe)}: ${parts.join(', ')}`, q: f.at[0], r: f.at[1] });
  }
  if (against.length) sections.push({ title: 'Gegen dich', lines: against });

  // Weltgeschehen: Eroberungen und Niederlagen anderer, soweit du sie kennst.
  const known = new Set((st.explored && st.explored[p]) || []);
  const world = [];
  for (const e of all.filter(e => e.victim !== p)) {
    if (e.kind === 'eliminated') world.push({ tone: 'info', text: `${name(e.victim)} wurde von ${name(e.by)} besiegt` });
    else if (e.kind === 'cityLost' && known.has(e.q + ',' + e.r)) {
      world.push({ tone: 'info', text: `${name(e.by)} hat eine Stadt von ${e.victim ? name(e.victim) : 'neutral'} erobert`, q: e.q, r: e.r });
    } else if (e.kind === 'war' && e.victim) world.push({ tone: 'info', text: `${name(e.by)} hat ${name(e.victim)} den Krieg erklärt` });
  }
  if (world.length) sections.push({ title: 'In der Welt', lines: world.slice(0, 4) });

  // Deine Lage: Einkommen, Rang, Bedrohungen, offene Aufgaben.
  const rank = R.ranking(st).filter(x => R.alive(st, x.player));
  const place = rank.findIndex(x => x.player === p) + 1;
  const status = [];
  const threats = R.threatenedCities(st, p);
  if (threats.length) status.push({ tone: 'warn', text: `${threats.length === 1 ? 'Eine Stadt ist' : threats.length + ' Städte sind'} bedroht`, q: threats[0].q, r: threats[0].r });
  const pending = R.citiesFor(st, p).find(c => R.pendingLevel(c));
  if (pending) status.push({ tone: 'good', text: 'Eine Stadt ist aufgestiegen – Belohnung wählen', q: pending.q, r: pending.r });
  const ready = R.readyMonuments(st, p);
  if (ready.length) status.push({ tone: 'good', text: `Monument bereit: ${IMPROVEMENTS[ready[0]].name}` });
  if (!against.length && !world.length && !status.length) return;
  app.lastReport = {
    head: `Runde ${st.round} · +${R.incomeFor(st, p)} Sterne · Platz ${place} von ${rank.length}${rank[0] && rank[0].player !== p ? ` · vorn: ${name(rank[0].player)}` : ''}`,
    sections: status.length ? [...sections, { title: 'Bei dir', lines: status }] : sections
  };
  ui.showNews(app.lastReport);
  persist();
}

// KI-Botschaft je Persönlichkeit, z. B. beim ersten Treffen oder bei Krieg.
function quote(ai, kind) {
  const st = app.state;
  const persona = PERSONAS[R.personaOf(st, ai)];
  if (!persona || !persona.lines[kind]) return;
  const lines = persona.lines[kind];
  const line = lines[(st.round + ai.length + kind.length) % lines.length];
  ui.toast(`„${line}“ – ${needName(st, ai)} (${persona.name})`, 'quote');
}

// Erste Begegnung mit einer KI: Begrüßung in ihrem Ton.
function greetNewFaces() {
  const st = app.state, me = viewer();
  if (!st || !me || !st.persona) return;
  if (!app.metSeen || app.metSeen.gen !== app.gen) {
    app.metSeen = { gen: app.gen, set: new Set(st.players.filter(p => R.hasMet(st, me, p))) };
    return;
  }
  for (const p of st.players) {
    if (p === me || app.metSeen.set.has(p) || !R.hasMet(st, me, p)) continue;
    app.metSeen.set.add(p);
    quote(p, 'meet');
  }
}

// Neu besiegte Stämme einmal melden.
function announceEliminations() {
  const st = app.state;
  if (!st) return;
  if (!app.elimSeen || app.elimSeen.gen !== app.gen) {
    // Beim Laden eines Spiels bereits bekannte Niederlagen nicht erneut melden.
    app.elimSeen = { gen: app.gen, set: new Set(Object.keys(st.eliminated || {})) };
    return;
  }
  if (!st.eliminated) return;
  const me = viewer();
  for (const [p, e] of Object.entries(st.eliminated)) {
    if (app.elimSeen.set.has(p)) continue;
    app.elimSeen.set.add(p);
    if (p === me) continue;
    if (e.by === me) quote(p, 'doom');
    const by = e.by === me ? 'dir' : e.by ? needName(st, e.by) : null;
    ui.toast(`${needName(st, p)} wurde besiegt${by ? ` – von ${by}` : ''}!`, e.by === me ? 'good' : '');
    if (e.by === me) sfx('win');
  }
}

// Neu freigeschaltete Monumente einmal ankündigen.
function announceMonuments() {
  if (!myTurn()) return;
  const p = actAs();
  if (R.checkMonuments(app.state, p).length) L.logAction(app.state, L.entry.monuments());
  if (!app.monAnnounced) app.monAnnounced = new Set();
  for (const t of R.readyMonuments(app.state, p)) {
    const key = `${app.gen}:${p}:${t}`;
    if (app.monAnnounced.has(key)) continue;
    app.monAnnounced.add(key);
    ui.toast(`Monument freigeschaltet: ${IMPROVEMENTS[t].name} – im Stadtmenü auf einem freien Feld errichten (+3 Bevölkerung)`, 'good');
    sfx('promote');
  }
}

// Stimmung der Musik: Schlussrunden im Perfektionsmodus, Bedrohung eigener Städte, sonst ruhig.
function musicMood() {
  const st = app.state;
  const v = viewer();
  if (!st || st.winner || app.reviewing) return 'calm';
  if (st.turnLimit && st.round > st.turnLimit - 5) return 'final';
  return v && R.threatenedCities(st, v).length ? 'war' : 'calm';
}

// Bedrohte Städte rot markieren und einmal pro Zug darauf hinweisen.
function warnThreats() {
  const mine = myTurn() && !app.state.winner;
  const threats = mine ? R.threatenedCities(app.state, actAs()) : [];
  render.setThreatMarkers(threats);
  if (!threats.length) return;
  // Mit app.gen: sonst bliebe die Warnung in Runde 1 einer neuen Partie aus.
  const key = `${app.gen}:${app.state.round}:${actAs()}`;
  if (app.threatWarned === key) return;
  app.threatWarned = key;
  ui.toast(threats.length === 1
    ? 'Achtung: Eine deiner Städte ist bedroht (rot markiert)'
    : `Achtung: ${threats.length} deiner Städte sind bedroht (rot markiert)`, 'warn');
}

// Reihum zur nächsten Einheit springen, die noch etwas tun kann.
function nextIdle() {
  if (!myTurn()) return;
  const idle = R.idleUnits(app.state, actAs());
  if (!idle.length) return;
  const cur = app.sel && app.sel.kind === 'unit' ? idle.findIndex(u => u.id === app.sel.id) : -1;
  const u = idle[(cur + 1) % idle.length];
  selectUnit(u.id);
  render.cameraTo(u.q, u.r, true);
  refresh();
}

// Felder, die der Betrachter kennt (Reichweiten im Nebel verraten sonst Gelände).
function knownKeys(keys) {
  const v = viewer();
  if (!v) return keys;
  return keys.filter(k => { const [q, r] = k.split(',').map(Number); return R.isExplored(app.state, v, q, r); });
}

// Gefahrenkarte (Knopf „Gefahr“ an der Kamera, Taste G): alle Felder, die
// sichtbare Gegner im nächsten Zug angreifen könnten.
function dangerTiles() {
  const st = app.state;
  const v = viewer();
  if (!app.danger || !st || !v || st.winner) return null;
  const out = new Set();
  for (const e of st.units) {
    if (!R.hostile(st, v, e.owner) || !R.isVisible(st, v, e.q, e.r)) continue;
    for (const k of R.threatReach(st, e).hit) out.add(k);
  }
  return knownKeys([...out]);
}

function highlight(opts) {
  render.setHighlights({ threat: dangerTiles(), ...opts });
}

function toggleDanger() {
  app.danger = !app.danger;
  document.querySelectorAll('[data-cam="danger"]').forEach(b => b.setAttribute('aria-pressed', app.danger ? 'true' : 'false'));
  updateSelection();
}

function updateSelection() {
  const st = app.state;
  if (!st) return;
  if (app.sel) {
    if (app.sel.kind === 'unit' && !R.findUnit(st, app.sel.id)) app.sel = null;
    else if (app.sel.kind === 'city' && !R.cityAt(st, app.sel.q, app.sel.r)) app.sel = null;
  }
  if (!app.sel) {
    highlight({});
    ui.hidePanel();
    ui.hideUnitChip();
    return;
  }
  if (app.sel.kind === 'unit') {
    const u = R.findUnit(st, app.sel.id);
    const canCommand = myTurn() && u.owner === ctx().actAs && !u.acted;
    // Rückzug/Durchhalten: nach dem Angriff darf die Einheit noch weiterziehen.
    const canMove = myTurn() && u.owner === ctx().actAs && u.mp > 0;
    const canBridge = myTurn() && u.owner === ctx().actAs && !u.acted;
    const pend = app.pending && app.pending.unitId === u.id && !app.pending.until ? app.pending : null;
    // Fremde Einheit: zeigen, wohin sie im nächsten Zug ziehen und was sie angreifen könnte.
    const foreign = u.owner !== ctx().actAs && viewer() && u.owner !== viewer();
    const tr = foreign ? R.threatReach(st, u) : null;
    highlight({
      ...(tr ? { reach: knownKeys([...tr.move.keys()]), threat: knownKeys(tr.hit) } : {}),
      selected: u.q + ',' + u.r,
      target: pend ? pend.key : null,
      move: canMove ? R.reachableMap(st, u) : null,
      attack: canCommand ? R.attackTargets(st, u) : null,
      bridge: canBridge ? R.bridgeOptions(st, u).flatMap(o => o.tiles) : null
    });
    let hint = null;
    let duel = null;
    if (pend) {
      const [tq, tr] = pend.key.split(',').map(Number);
      const foe = R.unitAt(st, tq, tr);
      if (pend.kind === 'attack' && foe) {
        const res = R.battleResults(st, u, foe);
        const range = Math.max(...[u.q - tq, u.r - tr, u.q - tq + u.r - tr].map(Math.abs));
        const back = res.damage >= foe.hp ? 0 : (R.rangeOf(st, foe) >= range && !UNITS[foe.type].abilities.includes('stiff') ? res.retaliation : 0);
        hint = `Nochmal tippen zum Angreifen · ${res.damage >= foe.hp ? 'besiegt ' + UNITS[foe.type].name : res.damage + ' Schaden'}${back ? ' · Gegenschlag ' + back : ''}`;
        // Kampfvorschau als Schild am Ziel: beide Einheiten vorher und nachher.
        duel = { q: tq, r: tr, foe, damage: Math.min(res.damage, foe.hp), back };
      } else hint = 'Ziel gewählt – nochmal tippen zum Ziehen';
    }
    // Details klappen die Werkzeugreihe auf (statt eines eigenen Fensters).
    ui.hidePanel();
    ui.showUnitChip(st, u, { ...ctx(), hint, duel, expanded: app.panelOpen });
  } else {
    const city = R.cityAt(st, app.sel.q, app.sel.r);
    highlight({ selected: city.q + ',' + city.r });
    ui.hideUnitChip();
    ui.showCityPanel(st, city, ctx());
  }
}

// Einheit wählen. Eine neu gewählte Einheit zeigt nur die kleine Leiste;
// `open` öffnet direkt das Info-Menü.
// Auswahlklang je Einheitenart: Schiffe tiefer, Luft höher, Reiter heller, Riesen dumpf.
function unitPitch(type) {
  const u = UNITS[type];
  if (!u) return 1;
  const ab = u.abilities || [];
  if (ab.includes('water')) return 0.8;
  if (ab.includes('air')) return 1.3;
  if (u.hp >= 20) return 0.66;
  if (u.move >= 3) return 1.15;
  if (u.range >= 2) return 1.06;
  return 1;
}

function selectUnit(id, open = false) {
  const same = app.sel && app.sel.kind === 'unit' && app.sel.id === id;
  if (!same) {
    app.pending = null;
    const u = app.state && R.findUnit(app.state, id);
    if (u) sfx('select', { pitch: unitPitch(u.type) });
  }
  app.sel = { kind: 'unit', id };
  app.panelOpen = open || (same && app.panelOpen);
}

function humanDefeated() {
  return app.mode === 'bot' && !!app.state && !app.state.winner && R.isEliminated(app.state, 'player_1');
}

function checkWinnerUI() {
  if (!app.state || app.reviewing) return;
  const over = app.state.winner || humanDefeated();
  if (over && app.endSound !== app.gen) {
    app.endSound = app.gen;
    const me = app.mode === 'online' ? app.myRole : 'player_1';
    music.duck(5000);
    sfx(app.state.winner && (app.mode === 'hotseat' || app.state.winner === me) ? 'win' : 'lose');
  }
  // Online-Partien liegen nicht im lokalen Spielstand: den einer lokalen Partie behalten.
  if (app.state.winner) { if (!app.online) clearSave(); ui.showWinner(app.state, ctx()); recordProfile(); }
  else if (humanDefeated()) {
    clearSave();
    // Mission, Herausforderung und Lektion starten beim Wiederholen sich selbst neu, nicht leichter.
    const fixed = app.state.mission || app.state.daily || app.state.weekly || app.state.tutorial;
    const easier = !fixed && (app.state.aiLevel !== 'easy' || app.state.players.length > 2);
    ui.showDefeat(app.state, ctx(), { easier, retry: true });
    recordProfile();
  }
}

// Beendete Partie einmal ins Profil eintragen (Solo gegen KI und online).
// Vorsprung vor dem Zweiten als Anteil der eigenen Punkte (nur wenn vorne).
function leadMargin(st, me) {
  const pts = p => (st.finalScores && st.finalScores[p] != null ? st.finalScores[p] : R.score(st, p));
  const mine = pts(me);
  const rest = (st.players || []).filter(p => p !== me).map(pts);
  if (!rest.length || mine <= Math.max(...rest)) return null;
  return (mine - Math.max(...rest)) / Math.max(1, mine);
}

function recordProfile() {
  const st = app.state;
  const me = app.mode === 'online' ? app.myRole : app.mode === 'bot' ? 'player_1' : null;
  if (!me) { ui.showProfileResult(null); return; }
  // Testpartien (Admin-Panel) zählen nur auf Wunsch fürs Profil, nie für die Bestenliste.
  if ((st.admin && !st.adminScore) || (st.coached && (st.daily || st.weekly))) {
    if (app.recordedGen !== app.gen) { app.recordedGen = app.gen; app.lastResult = null; ui.toast('Testpartie: nicht gewertet'); }
    ui.showProfileResult(null);
    return;
  }
  if (app.recordedGen !== app.gen) {
    app.recordedGen = app.gen;
    const score = st.finalScores && st.finalScores[me] != null ? st.finalScores[me] : R.score(st, me);
    const profile = P.loadProfile();
    // Online-Partien bleiben nach dem Ende abrufbar: jede nur einmal zählen.
    const gid = app.online ? 'online:' + app.gameId : null;
    if (gid && (profile.seen || []).includes(gid)) { app.lastResult = null; ui.showProfileResult(null); return; }
    const facts = P.gameFacts(st, me, { won: st.winner === me, mode: app.mode, score });
    app.lastResult = P.recordGame(profile, facts);
    app.lastResult.badges = P.gameBadges({ ...facts, margin: leadMargin(st, me), lost: (st.lostBy && st.lostBy[me]) || 0 });
    if (gid) profile.seen = [...(profile.seen || []), gid].slice(-50);
    P.saveProfile(profile);
    syncOnline(profile, st, me, score);
    if (app.lastResult.achievements.length || app.lastResult.levelAfter > app.lastResult.levelBefore) sfx('promote');
  }
  if (app.lastResult) ui.showProfileResult(app.lastResult, P.levelProgress(P.loadProfile().xp), P.ACHIEVEMENTS);
  else ui.showProfileResult(null);
  // Passende Stufe: nach drei Siegen in Folge eine schwerere anbieten (freie Partien gegen die KI).
  const advice = app.mode === 'bot' && !st.mission && !st.daily && !st.weekly ? P.difficultyAdvice(P.loadProfile()) : null;
  if (advice && advice.dir === 'up' && st.winner === 'player_1') ui.offerHarder(advice.level, AI_LEVELS[advice.level].label);
}

// Mit Namen: Tages-/Wochenwertung einreichen und das Profil auf dem Server
// sichern (für andere Geräte). Ohne Verbindung bleibt alles lokal.
async function syncOnline(profile, st, me, score) {
  if (!profile.name) {
    if (st.daily || st.weekly) ui.toast('Wähle im Menü einen Namen, dann zählen deine Punkte in der Bestenliste.');
    return;
  }
  const kind = st.admin || st.coached ? null : st.daily ? 'daily' : st.weekly ? 'weekly' : null;
  if (kind) {
    if (!Array.isArray(st.actions)) {
      ui.toast('Diese Partie wurde vor dem letzten Update begonnen und zählt nicht für die Bestenliste.', 'warn');
    } else {
      await submitScore({ kind, period: st.daily || st.weekly, score, tribe: st.tribes ? st.tribes[me] : null, round: st.round, actions: st.actions });
    }
  }
  await net.saveRemoteProfile(profile, P.levelOf(profile.xp));
}

// Bestenlisten-Ergebnisse, die ohne Verbindung nicht ankamen. Der Server nimmt
// sie noch bis zum Ende des nächsten Tages an; dann wird erneut gesendet.
const SCORE_OUTBOX = 'pb_score_outbox';

function scoreOutbox() {
  try {
    const list = JSON.parse(localStorage.getItem(SCORE_OUTBOX) || '[]');
    return Array.isArray(list) ? list : [];
  } catch (e) { return []; }
}

function setScoreOutbox(list) {
  try {
    if (list.length) localStorage.setItem(SCORE_OUTBOX, JSON.stringify(list.slice(-3)));
    else localStorage.removeItem(SCORE_OUTBOX);
  } catch (e) { /* Speicher voll: dann eben nicht merken */ }
}

async function submitScore(claim, retry = false) {
  const res = await net.submitScore(claim.kind, claim.period, claim.score, claim.tribe, claim.round, claim.actions);
  const same = c => c.kind === claim.kind && c.period === claim.period && c.score === claim.score && c.actions.length === claim.actions.length;
  if (res.offline) {
    if (!retry) {
      setScoreOutbox([...scoreOutbox().filter(c => !same(c)), claim]);
      ui.toast('Bestenliste: keine Verbindung. Das Ergebnis wird gesendet, sobald das Spiel wieder online ist.', 'warn');
    }
    return;
  }
  setScoreOutbox(scoreOutbox().filter(c => !same(c)));
  const d = res.data;
  if (d && d.duplicate && d.status === 'ok') ui.toast('Dieses Ergebnis ist schon in der Bestenliste gewertet.', 'good');
  else if (d && d.duplicate && d.status === 'rejected') ui.toast('Dieses Ergebnis wurde bei der Prüfung abgelehnt' + (d.reason ? ': ' + d.reason : '.'), 'warn');
  else if (d) ui.toast((retry ? 'Nachgereicht: ' : '') + 'Ergebnis eingereicht. Es erscheint in der Bestenliste, sobald es geprüft ist (meist nach wenigen Minuten).', 'good');
  else if (res.error) ui.toast('Bestenliste: ' + res.error, 'warn');
}

// Nur ein Durchlauf zugleich (Seitenstart und „online“ können sich überschneiden),
// sonst ginge dasselbe Ergebnis doppelt an den Server.
let retryingScores = false;
async function retryScores() {
  if (retryingScores || !scoreOutbox().length) return;
  retryingScores = true;
  try {
    for (const claim of scoreOutbox()) await submitScore(claim, true);
  } finally {
    retryingScores = false;
  }
}

function chooseName() {
  const profile = P.loadProfile();
  ui.askName(profile.name, async name => {
    const res = await net.claimName(name);
    if (res.error) return res.error;
    const fresh = P.loadProfile();
    fresh.name = res.data.name;
    P.saveProfile(fresh);
    await net.saveRemoteProfile(fresh, P.levelOf(fresh.xp));
    ui.toast(`Willkommen, ${res.data.name}!`, 'good');
    showMenu();
    return null;
  }, { check: checkName });
}

function profileCodeDialog() {
  ui.askName(net.profileCode(), async code => {
    code = String(code || '').trim();
    if (code === net.profileCode()) return null;
    const res = await net.adoptProfileCode(code);
    if (res.error) return res.error;
    const { profile, matches } = res.data;
    if (profile) {
      P.saveProfile(P.sanitizeProfile({ ...(profile.data || {}), name: profile.name }));
      ui.toast(`Profil von ${profile.name} geladen`, 'good');
    } else ui.toast(`Code übernommen: ${matches} Online-${matches === 1 ? 'Partie' : 'Partien'}`, 'good');
    showMenu();
    return null;
  }, {
    title: 'Profil-Code', max: 64, ok: 'Übernehmen',
    text: 'Das ist dein geheimer Profil-Code. Gib ihn auf einem anderen Gerät hier ein, um Name, Stufe, Erfolge und deine Online-Partien mitzunehmen. Verrate ihn niemandem – wer ihn kennt, spielt als du. Speichere ihn als Datei, sonst ist alles weg, wenn der Browser seine Daten löscht.',
    extra: [
      { label: 'Als Datei speichern', run: () => downloadProfileCode() },
      { label: 'Neuen Code erzeugen', run: close => { close(); renewProfileCode(); } }
    ]
  });
}

function downloadProfileCode() {
  const name = P.loadProfile().name;
  const text = `Poly Battle – Profil-Code${name ? ' von ' + name : ''}\n\n${net.profileCode()}\n\n` +
    `Im Spiel unter Profil → Profil-Code eingeben, um Profil und Online-Partien auf einem anderen Gerät zu nutzen.\n` +
    `Geheim halten: Wer den Code kennt, spielt als du.\n`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  a.download = 'poly-battle-profil-code.txt';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// Hat jemand den Code gesehen: neuen erzeugen, der alte gilt danach nirgends mehr.
function renewProfileCode() {
  ui.showConfirm('Neuen Profil-Code erzeugen? Der alte Code funktioniert danach nirgends mehr, auch nicht auf deinen anderen Geräten. Dort musst du den neuen Code eingeben.', async () => {
    const res = await net.renewProfileCode();
    if (res.error) { ui.toast(res.error, 'warn'); return; }
    ui.toast(res.data && res.data.recovered ? 'Der neue Code vom letzten Versuch ist aktiv. Speichere ihn am besten gleich als Datei.'
      : 'Neuer Profil-Code aktiv. Speichere ihn am besten gleich als Datei.', 'good');
    profileCodeDialog();
  }, { yes: 'Neuen Code erzeugen' });
}

async function showBoard(kind) {
  const period = kind === 'daily' ? P.dateKey() : P.weekKey();
  // Schnell zwischen Tag und Woche gewechselt: nur die letzte Antwort zeigen.
  const ask = app.boardAsk = (app.boardAsk || 0) + 1;
  ui.renderBoard(null, kind);
  const res = await net.leaderboard(kind, period);
  if (ask === app.boardAsk) ui.renderBoard(res, kind, P.loadProfile().name);
}

// Lokale Partien nach jeder Aktion sichern (Neuladen / Tab schließen).
function persist() {
  if (app.online || !app.state) return;
  if (humanDefeated()) { clearSave(); return; }
  saveGame(app.mode, app.state);
}

const NEWS_KEY = 'pb_news';
function newsSeen() {
  try { return localStorage.getItem(NEWS_KEY); } catch (e) { return ui.NEWS.id; }
}
function markNewsSeen() {
  try { localStorage.setItem(NEWS_KEY, ui.NEWS.id); } catch (e) { /* ohne Speicher: nichts merken */ }
}

function showMenu() {
  const profile = P.loadProfile();
  ui.renderProfile(profile, P.levelProgress(profile.xp), P.dailyChallenge(), P.ACHIEVEMENTS, P.weeklyChallenge());
  ui.renderLooks(profile, P.COSMETICS, P.cosmeticUnlocked, P.cosmeticHint, P.lookOf(profile));
  ui.renderCampaign(profile, K.MISSIONS, K.missionUnlocked, K.campaignStars(profile));
  ui.setContinue(saveInfo());
  const fresh = !profile.games && !saveInfo() && !T.doneLessons().length;
  ui.setWelcome(fresh);
  // Neue Spieler kennen nichts anderes: Neuigkeiten gelten für sie als gesehen.
  if (fresh) markNewsSeen();
  ui.setNews(!fresh && newsSeen() !== ui.NEWS.id);
  ui.renderOnlineActions(onlineActions());
  ui.showMenu();
  loadMyMatches();
}

async function saveOnline() {
  if (!app.online || !app.gameId) return;
  // Eigenes Aussehen mitschicken (Mitspieler setzen ihres beim ersten Speichern).
  if (app.myRole) {
    if (!app.state.looks) app.state.looks = {};
    app.state.looks[app.myRole] = P.lookOf(P.loadProfile());
  }
  app.state.rev = (app.state.rev || 0) + 1;
  clearTimeout(app.saveRetry);
  const gen = app.gen;
  const { error, rejected, merged } = await net.saveMatch(app.gameId, app.state, app.state.admin ? AP.adminKey() : null);
  if (!error) {
    app.lastMoveAt = new Date().toISOString();
    // Ist jetzt ein anderer Mensch dran, schickt der Server ihm eine
    // Push-Nachricht (er prüft selbst, ob und an wen; höchstens einmal je Stand).
    const next = app.state.turn;
    if (next && next !== app.myRole && !R.isBot(app.state, next) && !app.state.winner) net.pushTurn(app.gameId).catch(() => {});
    // Jemand hat während des Zuges aufgegeben: den ergänzten Stand holen.
    if (merged) {
      const { match } = await net.fetchMatch(app.gameId);
      if (app.gen === gen && match && validState(match.game_state) && (match.game_state.rev || 0) > (app.state.rev || 0)) {
        announceHanded(app.state, match.game_state);
        adopt(match.game_state);
        render.syncBoard(app.state, viewer());
        refresh();
      }
    }
    return;
  }
  ui.toast(error, 'warn');
  // Keine Verbindung: gleich noch einmal versuchen, sonst ginge ein beendeter
  // Zug verloren und alle warteten.
  if (!rejected) {
    app.saveRetry = setTimeout(() => { if (app.online && app.gen === gen) saveOnline(); }, 5000);
    return;
  }
  // Server hat den Zug abgelehnt: auf den gültigen Stand der Datenbank zurück.
  // Rechnete dieses Gerät gerade KIs, hat das inzwischen ein Mitspieler
  // übernommen: aufhören, sonst rechnen zwei Geräte dieselben Züge.
  if (app.botDriver) {
    app.botRun = (app.botRun || 0) + 1;
    app.botDriver = false;
    app.busy = false;
  }
  const { match } = await net.fetchMatch(app.gameId);
  // Inzwischen eine andere Partie geöffnet: deren Stand nicht überschreiben.
  if (app.gen !== gen) return;
  if (match && validState(match.game_state)) {
    app.lastMoveAt = match.last_move_at || app.lastMoveAt;
    adopt(match.game_state);
    app.sel = null;
    render.syncBoard(app.state, viewer());
    refresh();
  }
}

function announce(events) {
  for (const ev of events) {
    if (ev.kind === 'capture') {
      ui.toast(!ev.to ? 'Stadt neutralisiert' : ev.from ? `Stadt erobert! (${needName(app.state, ev.to)})` : `Dorf eingenommen! (${needName(app.state, ev.to)})`, 'good');
      if (ev.from && R.isBot(app.state, ev.from) && ev.to === viewer()) quote(ev.from, 'loseCity');
      sfx('capture');
      if (ev.from) music.duck(2200);
      if (ev.city) {
        render.celebrate(ev.city.q, ev.city.r, R.playerColor(app.state, ev.to), true);
        render.dust(ev.city.q, ev.city.r, true);
        render.shake(ev.from ? 0.6 : 0.35);
      }
    } else if (ev.kind === 'bounty') {
      if (ev.player === actAs()) ui.toast(`Gegner besiegt: +${ev.stars} Stern Beute`, 'good');
    } else if (ev.kind === 'provoke') {
      ui.toast(`Du hast ${needName(app.state, ev.player)} angegriffen – die Schonfrist gegen diesen Stamm ist vorbei.`, 'warn');
    } else if (ev.kind === 'ruin') {
      ui.toast(`Ruine erkundet: ${ev.text}`, 'good');
      sfx('coin');
    } else if (ev.kind === 'lighthouse') {
      ui.toast(ev.text, 'good');
      sfx('coin');
    } else if (ev.kind === 'promote') {
      ui.toast(`${UNITS[ev.type].name} wird Veteran! (+5 Leben, voll geheilt)`, 'good');
      sfx('promote');
    } else if (ev.kind === 'embark') {
      ui.toast('Eingeschifft – die Einheit fährt jetzt als Boot');
      sfx('splash');
    } else if (ev.kind === 'disembark') {
      ui.toast('An Land gegangen');
      sfx('move');
    } else if (ev.kind === 'note') {
      ui.toast(ev.text);
    }
  }
}

async function afterAction(events = []) {
  setUndo(app.undoNext || null);
  app.undoNext = null;
  ui.showCoach(null);
  app.pending = null;
  announce(events);
  app.busy = false;
  refresh();
  const token = (app.state.round || 0) + ':' + app.state.turn;
  if (myTurn() && !anyIdle(actAs()) && app.idleWarned !== token) {
    app.idleWarned = token;
    ui.toast('Alle Einheiten erledigt – Zug beenden', 'good');
  }
  persist();
  if (botsToRun()) {
    // Online den beendeten Zug sofort speichern: schließt jemand den Tab,
    // während die KI rechnet, übernimmt ein Mitspieler (siehe save_match).
    if (app.online) await saveOnline();
    // KI-Züge laufen hier; maybeBot speichert online selbst.
    await maybeBot();
    return;
  }
  app.botDriver = false;
  await saveOnline();
  offerReward();
  offerDiplomacy();
}

// --- Diplomatie -------------------------------------------------------------

function doOfferPeace(to) {
  if (!myTurn()) return;
  const res = R.offerPeace(app.state, actAs(), to);
  if (!res.ok) { ui.toast(res.reason, 'warn'); sfx('error'); return; }
  L.logAction(app.state, L.entry.peace(to));
  const name = needName(app.state, to);
  if (res.accepted) { ui.toast(`Frieden mit ${name} geschlossen`, 'good'); quote(to, 'peaceYes'); sfx('peace'); }
  else if (res.pending) ui.toast(`Friedensangebot an ${name} gesendet`, 'good');
  else { ui.toast(`${name} lehnt ab (neuer Versuch in 3 Runden)`, 'warn'); quote(to, 'peaceNo'); sfx('error'); }
  ui.showOverview(app.state, overviewCtx());
  afterAction();
}

function doDeclareWar(to) {
  if (!myTurn()) return;
  ui.showConfirm(`${needName(app.state, to)} den Krieg erklären? Ein neuer Frieden ist frühestens in 3 Runden möglich.`, () => {
    // Der Dialog kann offen bleiben, während ein Online-Update den Zug beendet.
    if (!myTurn()) return;
    const res = R.declareWar(app.state, actAs(), to);
    if (!res.ok) { ui.toast(res.reason, 'warn'); return; }
    L.logAction(app.state, L.entry.war(to));
    ui.toast(`Krieg mit ${needName(app.state, to)}!`, 'warn');
    sfx('war');
    ui.hideOverview();
    afterAction();
  }, { yes: 'Krieg erklären' });
}

// Friedensangebot beantworten (Dialog oder Übersicht).
function doRespondPeace(from, accept) {
  if (!myTurn()) return;
  const res = R.respondPeace(app.state, actAs(), from, accept);
  if (!res.ok) return;
  L.logAction(app.state, L.entry.respond(from, accept));
  if (accept) { ui.toast(`Frieden mit ${needName(app.state, from)} geschlossen`, 'good'); sfx('peace'); }
  else ui.toast('Angebot abgelehnt');
  if (ui.isOverviewOpen()) ui.showOverview(app.state, overviewCtx());
  afterAction();
}

// Eingehendes Friedensangebot dem Spieler am Zug vorlegen.
function offerDiplomacy() {
  if (!myTurn() || ui.isRewardOpen() || ui.isConfirmOpen()) return;
  const me = actAs();
  const offer = (app.state.peaceOffers || []).find(o => o.to === me);
  if (!offer) return;
  const answer = accept => doRespondPeace(offer.from, accept);
  ui.showConfirm(`${needName(app.state, offer.from)} bietet dir Frieden an. Solange er gilt, könnt ihr euch nicht angreifen und nicht die Städte des anderen betreten.`,
    () => answer(true), { onNo: () => answer(false), yes: 'Frieden schließen', no: 'Ablehnen' });
}

function actAs() {
  return ctx().actAs;
}

function showLastReport() {
  if (app.lastReport) ui.showNews(app.lastReport);
  else ui.toast('Noch kein Rundenbericht in diesem Spiel');
}

function toggleDetails() {
  if (!app.sel || app.sel.kind !== 'unit') return;
  app.panelOpen = !app.panelOpen;
  refresh();
}

// Übersicht immer mit dem Knopf für den letzten Rundenbericht, wenn es einen gibt.
function overviewCtx() {
  return { ...ctx(), hasReport: !!app.lastReport };
}

// Panels und Dialoge halten Objekte aus dem Stand, mit dem sie gezeichnet
// wurden. Ersetzt ein Online-Update den Stand, würde eine Aktion sonst ein
// verwaistes Objekt ändern – deshalb immer im aktuellen Stand nachschlagen.
function liveCity(city) {
  return city ? R.cityAt(app.state, city.q, city.r) : null;
}

function liveUnit(unit) {
  return unit ? R.findUnit(app.state, unit.id) : null;
}

// Offene Stadt-Belohnung des aktiven Spielers direkt zur Auswahl anbieten.
function offerReward() {
  if (!myTurn() || ui.isRewardOpen()) return;
  const city = R.citiesFor(app.state, actAs()).find(c => R.pendingLevel(c));
  if (city) ui.showReward(app.state, city, ctx());
}

async function doChooseReward(city, id) {
  city = liveCity(city);
  if (!city) return;
  const log = L.entry.reward(city, id);
  const res = R.chooseReward(app.state, city, id, actAs());
  if (!res.ok) { ui.toast(res.reason, 'warn'); sfx('error'); return; }
  L.logAction(app.state, log);
  app.busy = true;
  ui.toast(`${CITY_REWARDS[id].name} gewählt`, 'good');
  sfx('coin');
  await render.syncBoard(app.state, viewer());
  await afterAction(res.events);
}

function viewer() {
  if (!app.state) return null;
  // Nach Spielende: ganze Karte ohne Nebel.
  if (app.reviewing) return null;
  if (app.mode === 'hotseat') return app.state.turn;
  if (app.mode === 'bot') return 'player_1';
  if (app.mode === 'online') return app.myRole || null;
  return null;
}

// Rückgängig: nur für Bewegungen in lokalen Partien, die nichts Neues zeigen
// (kein neues Feld entdeckt, kein Gegner neu in Sicht, kein Ereignis wie
// Eroberung oder Ruine). Jede andere Aktion und das Zugende löschen es.
function sightSignature(st, p) {
  const seen = st.units.filter(u => u.owner !== p && R.isVisible(st, p, u.q, u.r)).map(u => u.id).sort().join(',');
  return ((st.explored && st.explored[p]) || []).length + '|' + seen;
}

function canOfferUndo() {
  return !app.online && !app.reviewing && !(app.state && app.state.tutorial) && (app.mode === 'bot' || app.mode === 'hotseat');
}

function setUndo(snap) {
  app.undo = snap;
  ui.setUndo(!!snap);
}

function doUndo() {
  const snap = app.undo;
  if (!snap || app.busy || !myTurn() || snap.gen !== app.gen) { setUndo(null); return; }
  setUndo(null);
  adopt(JSON.parse(snap.json));
  app.sel = snap.sel;
  app.pending = null;
  render.syncBoard(app.state, viewer());
  sfx('move', { pitch: 0.8 });
  refresh();
  persist();
}

async function doMove(unit, q, r) {
  app.busy = true;
  render.setMovePath(unit.id, R.pathTo(app.state, unit, q, r));
  const log = L.entry.move(unit, q, r);
  const me = unit.owner;
  const before = canOfferUndo() ? { json: JSON.stringify(app.state), sight: sightSignature(app.state, me), sel: { kind: 'unit', id: unit.id }, gen: app.gen } : null;
  const res = R.moveUnit(app.state, unit, q, r);
  if (!res.ok) { app.busy = false; refresh(); return; }
  L.logAction(app.state, log);
  const quiet = before && !res.events.length && sightSignature(app.state, me) === before.sight;
  app.undoNext = quiet ? before : null;
  if (!res.events.some(e => e.kind === 'embark')) sfx('move');
  app.sel = { kind: 'unit', id: unit.id };
  await render.syncBoard(app.state, viewer());
  await afterAction(res.events);
}

async function doAttack(attacker, defender) {
  app.busy = true;
  const log = L.entry.attack(attacker, defender);
  const { events, ok } = R.attack(app.state, attacker, defender);
  if (ok !== false) L.logAction(app.state, log);
  sfx(events.some(e => e.kind === 'kill') ? 'kill' : 'attack');
  // Erst der Schlagabtausch (Geschoss, Treffer), dann Umfallen und Nachrücken.
  await render.playCombat(events);
  await render.syncBoard(app.state, viewer());
  if (R.findUnit(app.state, attacker.id)) app.sel = { kind: 'unit', id: attacker.id };
  else app.sel = null;
  await afterAction(events);
}

async function doTrain(city, type) {
  city = liveCity(city);
  if (!city) return;
  const log = L.entry.train(city, type);
  const res = R.trainUnit(app.state, city, type, actAs());
  if (!res.ok) { ui.toast(res.reason, 'warn'); sfx('error'); return; }
  L.logAction(app.state, log);
  app.busy = true;
  ui.toast(`${UNITS[type].name} ausgebildet`, 'good');
  sfx('coin');
  await render.syncBoard(app.state, viewer());
  await afterAction();
}

async function doBuyPop(city) {
  city = liveCity(city);
  if (!city) return;
  const log = L.entry.buyPop(city);
  const res = R.buyPop(app.state, city, actAs());
  if (!res.ok) { ui.toast(res.reason, 'warn'); sfx('error'); return; }
  L.logAction(app.state, log);
  app.busy = true;
  ui.toast('Bevölkerung wächst', 'good');
  sfx('coin');
  render.celebrate(city.q, city.r);
  await render.syncBoard(app.state, viewer());
  await afterAction();
}

async function doImprove(city, type, q, r) {
  city = liveCity(city);
  if (!city) return;
  const log = L.entry.improve(city, type, q, r);
  const res = R.improve(app.state, city, type, q, r, actAs());
  if (!res.ok) { ui.toast(res.reason, 'warn'); sfx('error'); return; }
  L.logAction(app.state, log);
  app.busy = true;
  const def = IMPROVEMENTS[type];
  ui.toast(`${def ? def.name + ' gebaut' : 'Gebäude gebaut'}`, 'good');
  sfx(def && def.monument ? 'win' : 'build');
  render.celebrate(q, r, def && def.monument ? 0xfacc15 : 0x86efac, !!(def && def.monument));
  if (def && def.monument) render.shake(0.3);
  await render.syncBoard(app.state, viewer());
  await afterAction();
}

async function doBuildRoad(q, r, unit) {
  if (unit) { unit = liveUnit(unit); if (!unit) return; }
  const log = L.entry.road(q, r, unit);
  const res = R.buildRoad(app.state, actAs(), q, r, unit);
  if (!res.ok) { ui.toast(res.reason, 'warn'); sfx('error'); return; }
  L.logAction(app.state, log);
  app.busy = true;
  ui.toast('Weg gebaut', 'good');
  sfx('build');
  await render.syncBoard(app.state, viewer());
  await afterAction();
}

async function doFound(unit) {
  unit = liveUnit(unit);
  if (!unit) return;
  const log = L.entry.found(unit);
  const res = R.foundCity(app.state, unit, actAs());
  if (!res.ok) { ui.toast(res.reason, 'warn'); sfx('error'); return; }
  L.logAction(app.state, log);
  app.busy = true;
  ui.toast('Stadt gegründet', 'good');
  sfx('capture');
  await render.syncBoard(app.state, viewer());
  await afterAction();
}

async function doTrade(unit) {
  unit = liveUnit(unit);
  if (!unit) return;
  const log = L.entry.trade(unit);
  const res = R.trade(app.state, unit, actAs());
  if (!res.ok) { ui.toast(res.reason, 'warn'); sfx('error'); return; }
  L.logAction(app.state, log);
  app.busy = true;
  app.sel = null;
  ui.toast(`Handel ${res.foreign ? 'mit ' + needName(app.state, res.city.owner) : 'abgeschlossen'}: +${res.stars} Sterne`, 'good');
  sfx('build');
  render.floatAt(res.city.q, res.city.r, `+${res.stars}`, '#facc15');
  await render.syncBoard(app.state, viewer());
  await afterAction();
}

async function doHire(unit) {
  unit = liveUnit(unit);
  if (!unit) return;
  const log = L.entry.hire(unit);
  /** @type {any} */
  const res = R.hireMercenary(app.state, unit, actAs());
  if (!res.ok) { ui.toast(res.reason, 'warn'); sfx('error'); return; }
  L.logAction(app.state, log);
  app.busy = true;
  ui.toast(`${UNITS[res.type].name} angeworben`, 'good');
  sfx('coin');
  render.celebrate(res.unit.q, res.unit.r, 0xd6c7a1);
  await render.syncBoard(app.state, viewer());
  await afterAction();
}

async function doUpgrade(unit) {
  unit = liveUnit(unit);
  if (!unit) return;
  const from = UNITS[unit.type].name;
  const log = L.entry.upgrade(unit);
  const res = R.upgradeUnit(app.state, unit, actAs());
  if (!res.ok) { ui.toast(res.reason, 'warn'); sfx('error'); return; }
  L.logAction(app.state, log);
  app.busy = true;
  ui.toast(`${from} aufgerüstet zu ${UNITS[res.to].name}`, 'good');
  sfx('promote');
  render.celebrate(unit.q, unit.r, 0xfacc15);
  await render.syncBoard(app.state, viewer());
  await afterAction();
}

async function doLoadCargo(balloon, unitId) {
  balloon = liveUnit(balloon);
  const unit = R.findUnit(app.state, unitId);
  if (!balloon || !unit) return;
  const log = L.entry.load(balloon, unit);
  const res = R.loadCargo(app.state, balloon, unit);
  if (!res.ok) { ui.toast(res.reason, 'warn'); sfx('error'); return; }
  L.logAction(app.state, log);
  app.busy = true;
  ui.toast(`${UNITS[unit.type].name} steigt in den Ballon`, 'good');
  sfx('move');
  await render.syncBoard(app.state, viewer());
  await afterAction();
}

async function doUnloadCargo(balloon, q, r) {
  balloon = liveUnit(balloon);
  if (!balloon) return;
  const log = L.entry.unload(balloon, q, r);
  const res = R.unloadCargo(app.state, balloon, q, r);
  if (!res.ok) { ui.toast(res.reason, 'warn'); sfx('error'); return; }
  L.logAction(app.state, log);
  app.busy = true;
  ui.toast(`${UNITS[res.unit.type].name} abgesetzt`, 'good');
  sfx('move');
  await render.syncBoard(app.state, viewer());
  await afterAction(res.events);
}

async function doBuildBridge(unit, dir) {
  unit = liveUnit(unit);
  if (!unit) return;
  const log = L.entry.bridge(unit, dir);
  const res = R.buildBridge(app.state, unit, dir, actAs());
  if (!res.ok) { ui.toast(res.reason, 'warn'); sfx('error'); return; }
  L.logAction(app.state, log);
  app.busy = true;
  ui.toast('Brücke gebaut', 'good');
  sfx('build');
  await render.syncBoard(app.state, viewer());
  await afterAction();
}

async function doDestroyBridge(unit, q, r) {
  unit = liveUnit(unit);
  if (!unit) return;
  const log = L.entry.unbridge(unit, q, r);
  const res = R.destroyBridge(app.state, unit, q, r, actAs());
  if (!res.ok) { ui.toast(res.reason, 'warn'); sfx('error'); return; }
  L.logAction(app.state, log);
  app.busy = true;
  ui.toast('Brücke eingerissen', 'good');
  sfx('splash');
  await render.syncBoard(app.state, viewer());
  await afterAction();
}

function doDisband(unit) {
  const name = UNITS[unit.type].name;
  ui.showConfirm(`${name} auflösen? Du erhältst ${R.disbandRefund(unit)} Sterne zurück.`, async () => {
    const u = liveUnit(unit);
    if (!u || !myTurn()) return;
    const log = L.entry.disband(u);
    const res = R.disbandUnit(app.state, u, actAs());
    if (!res.ok) { ui.toast(res.reason, 'warn'); return; }
    L.logAction(app.state, log);
    sfx('select');
    app.busy = true;
    app.sel = null;
    ui.toast(`${name} aufgelöst (+${res.refund} Sterne)`, 'good');
    await render.syncBoard(app.state, viewer());
    await afterAction();
  });
}

function anyIdle(owner) {
  return R.idleUnits(app.state, owner).length > 0;
}

function doEndTurnNow() {
  ui.hideNews();
  app.pending = null;
  app.busy = true;
  app.sel = null;
  L.logAction(app.state, L.entry.end());
  R.endTurn(app.state);
  if (app.online) app.botDriver = true;
  sfx('turn');
  // Hotseat: erst Übergabe-Bildschirm, dann die Sicht des nächsten Spielers.
  if (app.mode === 'hotseat' && !app.state.winner) {
    ui.showHandover(needName(app.state, app.state.turn), () => {
      render.syncBoard(app.state, viewer());
      focusHome();
      afterAction();
    });
    app.busy = false;
    persist();
    refresh();
    return Promise.resolve();
  }
  return render.syncBoard(app.state, viewer()).then(() => afterAction());
}

async function doEndTurn() {
  if (!myTurn()) return;
  setUndo(null);
  const idle = R.idleUnits(app.state, actAs());
  if (app.mode !== 'hotseat' && idle.length) {
    ui.showConfirm(`Noch bereit: ${ui.describeUnits(idle)}. Zug trotzdem beenden?`, () => { if (myTurn()) doEndTurnNow(); });
    return;
  }
  await doEndTurnNow();
}

async function doResearch(techId) {
  const log = L.entry.research(techId);
  const res = R.research(app.state, techId, actAs());
  if (!res.ok) { ui.toast(res.reason, 'warn'); sfx('error'); return; }
  L.logAction(app.state, log);
  app.busy = true;
  ui.toast(`${TECHS[techId].name} erforscht`, 'good');
  sfx('research');
  await afterAction();
  if (ui.isTechOpen()) ui.openTech(app.state, ctx(), true);
}

// Spielt sich der KI-Schritt in Sichtweite des Menschen ab? Nur dann wird er
// animiert – Züge im Nebel laufen ohne Pause durch.
function botStepVisible(step) {
  const seen = (q, r) => R.isVisible(app.state, viewer() || 'player_1', q, r);
  const spots = [];
  for (const o of [step.unit, step.attacker, step.defender, step.city]) if (o) spots.push([o.q, o.r]);
  if (step.q != null) spots.push([step.q, step.r]);
  return spots.some(([q, r]) => seen(q, r));
}

// Einen KI-Schritt ausführen und für den Menschen sichtbar machen.
// Gibt zurück, ob er sichtbar war (dann folgt eine kurze Pause).
async function playBotStep(step, player) {
  const human = viewer() || 'player_1';
  const seen = (q, r) => R.isVisible(app.state, human, q, r);
  const visibleBefore = botStepVisible(step);
  if (step.kind === 'move' && visibleBefore) render.setMovePath(step.unit.id, R.pathTo(app.state, step.unit, step.q, step.r));
  /** @type {any} */
  const res = applyStep(app.state, step, player) || {};
  const visible = visibleBefore || botStepVisible(step);
  if (!visible && step.kind !== 'war') {
    render.syncBoard(app.state, viewer());
    return false;
  }
  if (step.kind === 'attack') {
    if (seen(step.defender.q, step.defender.r) || seen(step.attacker.q, step.attacker.r)) {
      sfx((res.events || []).some(e => e.kind === 'kill') ? 'kill' : 'attack');
    }
    await render.playCombat(res.events || []);
    await render.syncBoard(app.state, viewer());
    if ((res.events || []).some(e => e.kind === 'capture' && e.from === human)) {
      ui.toast(`${needName(app.state, player)} hat eine deiner Städte erobert!`, 'warn');
      quote(player, 'winCity');
    }
    return true;
  }
  for (const e of res.events || []) {
    if (e.kind === 'capture' && e.city && seen(e.city.q, e.city.r)) {
      render.dust(e.city.q, e.city.r, true);
      render.shake(e.from === human ? 0.6 : 0.3);
      sfx('capture', { pitch: e.from === human ? 0.75 : 1 });
    }
  }
  if (step.kind === 'move' && (res.events || []).some(e => e.kind === 'capture' && e.from === human)) {
    ui.toast(`${needName(app.state, player)} hat eine deiner Städte erobert!`, 'warn');
  }
  if (step.kind === 'war' && res.ok) {
    if (step.target === human) { ui.toast(`${needName(app.state, player)} bricht den Frieden und erklärt dir den Krieg!`, 'warn'); quote(player, 'war'); sfx('war'); }
  }
  if (step.kind !== 'research' && step.kind !== 'war') await render.syncBoard(app.state, viewer());
  return step.kind !== 'research';
}

// Ist gerade eine KI am Zug, die dieses Gerät rechnen soll? Lokal immer;
// online nur auf dem Gerät, das gerade seinen Zug beendet hat.
function botsToRun() {
  const st = app.state;
  if (!st || st.winner || !R.isBot(st, st.turn)) return false;
  if (app.mode === 'bot') return true;
  return app.mode === 'online' && app.botDriver;
}

// Menü-Einstellung „Gegnerzüge: Schnell“ (localStorage `pb_fast`).
function fastBots() {
  try { return localStorage.getItem('pb_fast') === '1'; } catch (e) { return false; }
}

async function maybeBot() {
  if (app.busy || !botsToRun()) return;
  const gen = app.gen;
  const run = app.botRun = (app.botRun || 0) + 1;
  const stale = () => gen !== app.gen || run !== app.botRun;
  app.busy = true;
  app.sel = null;
  refresh();
  // Schnelle Gegnerzüge (Menü): Animationen und Pausen der KI kürzer.
  const fast = fastBots();
  const pause = ms => sleep(fast ? Math.round(ms * 0.35) : ms);
  render.setTimeScale(fast ? 0.4 : 1);
  try {
    await pause(250);
    if (stale()) return;
    while (R.isBot(app.state, app.state.turn) && !app.state.winner && !humanDefeated()) {
      const player = app.state.turn;
      let steps = 0;
      while (app.state.turn === player && !app.state.winner) {
        if (stale()) return;
        let step = null;
        let shown = false;
        // Admin-Panel: pausierte KI beendet ihren Zug sofort.
        if (app.adminPauseAi) break;
        try {
          step = botStep(app.state, player);
          if (!step) break;
          shown = await playBotStep(step, player);
        } catch (e) {
          // Ein Fehler in einem KI-Schritt darf das Spiel nie einfrieren:
          // Zug dieser KI beenden und weiterspielen.
          console.error('KI-Fehler', step && step.kind, e);
          break;
        }
        ui.updateStrip(app.state, ctx());
        // Sichtbare Schritte kurz zeigen; unsichtbare nur gelegentlich dem
        // Browser Luft lassen, damit die Seite bedienbar bleibt.
        if (shown) await pause(260);
        else if (steps % 8 === 0) await sleep(0);
        if (stale()) return;
        steps++;
        if (steps > 220) break;
      }
      if (stale()) return;
      if (app.state.turn === player && !app.state.winner) {
        R.endTurn(app.state);
        await render.syncBoard(app.state, viewer());
        ui.updateStrip(app.state, ctx());
      }
      // Online nach jeder KI speichern: zeigt den anderen den Fortschritt und
      // hält die Partie lebendig, auch wenn mehrere KIs lange rechnen.
      if (app.online && R.isBot(app.state, app.state.turn) && !app.state.winner) await saveOnline();
      if (stale()) return;
    }
  } finally {
    if (run === app.botRun) render.setTimeScale(1);
  }
  app.busy = false;
  persist();
  // Online: erst jetzt (nach allen KI-Zügen) den Stand speichern – der Server
  // nimmt Speicherungen nur vom Spieler an, der zuletzt am Zug war.
  if (app.online) {
    app.botDriver = false;
    await saveOnline();
  }
  refresh();
  offerReward();
  offerDiplomacy();
}

async function onHexPick(key) {
  if (!app.state) return;
  const [q, r] = key.split(',').map(Number);
  if (AP.activeTool()) {
    if (app.busy) { ui.toast('Warte, bis die KI fertig ist', 'warn'); return; }
    if (AP.pick(q, r)) return;
  }
  if (app.state.winner || app.busy) return;
  const st = app.state;
  const v = viewer();
  const rawUnit = R.unitAt(st, q, r);
  // Feindliche Einheiten im Nebel lassen sich weder anwählen noch angreifen.
  const unit = rawUnit && (!v || rawUnit.owner === v || R.isVisible(st, v, q, r)) ? rawUnit : null;
  const rawCity = R.cityAt(st, q, r);
  // Städte im unentdeckten Nebel bleiben verborgen.
  const city = rawCity && R.cityView(st, v, rawCity) ? rawCity : null;

  // Bereits gewählte Einheit erneut antippen (auch Doppeltipp): erst das
  // Info-Menü öffnen; steht sie in einer Stadt, danach zum Stadtmenü wechseln.
  const prev = app.sel;
  if (unit && prev && prev.kind === 'unit' && prev.id === unit.id) {
    if (!app.panelOpen) app.panelOpen = true;
    else if (city) app.sel = { kind: 'city', q, r };
    sfx('select');
    refresh();
    return;
  }
  if (unit && city && prev && prev.kind === 'city' && prev.q === q && prev.r === r) {
    selectUnit(unit.id, true);
    refresh();
    return;
  }

  if (!myTurn()) {
    if (unit) selectUnit(unit.id);
    else app.sel = city ? { kind: 'city', q, r } : null;
    refresh();
    return;
  }

  // Zweiter Tipp auf ein vorgemerktes Ziel: ausführen (auch nach Wechsel ins Stadtmenü).
  const pend = app.pending;
  if (pend && pend.key === key && (!pend.until || performance.now() < pend.until)) {
    const me = R.findUnit(st, pend.unitId);
    app.pending = null;
    if (me && me.owner === actAs()) {
      if (pend.kind === 'attack' && unit && R.attackTargets(st, me).some(t => t.id === unit.id)) return doAttack(me, unit);
      if (pend.kind === 'move' && !unit && R.reachableMap(st, me).has(key)) return doMove(me, q, r);
    }
  }

  const sel = app.sel;
  if (sel && sel.kind === 'unit') {
    const me = R.findUnit(st, sel.id);
    if (me && me.owner === actAs() && (!me.acted || R.reachableMap(st, me).size)) {
      if (unit && unit.owner !== me.owner) {
        // Erster Tipp auf einen Gegner: nur vormerken und Vorschau zeigen.
        if (R.attackTargets(st, me).some(t => t.id === unit.id)) {
          app.pending = { unitId: me.id, key, kind: 'attack' };
          app.panelOpen = false;
          sfx('select');
        }
        refresh();
        return;
      } else if (!unit) {
        const reach = R.reachableMap(st, me);
        if (reach.has(key)) {
          if (city && city.owner === actAs()) {
            // Eigene Stadt: Antippen öffnet das Stadtmenü; nur ein schneller
            // Doppeltipp zieht die Einheit hinein.
            app.pending = { unitId: me.id, key, kind: 'move', until: performance.now() + 450 };
            app.sel = { kind: 'city', q, r };
            refresh();
            return;
          }
          app.pending = { unitId: me.id, key, kind: 'move' };
          app.panelOpen = false;
          sfx('select');
          refresh();
          return;
        }
      } else if (unit.owner === me.owner) {
        selectUnit(unit.id);
        refresh();
        return;
      } else if (city && city.owner === actAs()) {
        app.sel = { kind: 'city', q, r };
        refresh();
        return;
      }
    } else if (me && me.owner === actAs() && me.acted && unit && unit.owner === me.owner) {
      selectUnit(unit.id);
      refresh();
      return;
    }
  }

  if (unit) selectUnit(unit.id);
  else if (city) app.sel = { kind: 'city', q, r };
  else app.sel = null;
  refresh();
}

// --- Tutorial ---------------------------------------------------------------
// Lektionen und Schritte stehen in tutorial.js. Hier läuft der Ablauf: Schritt
// prüfen, Ziel (Knopf oder Feld) hervorheben, Text erst zeigen, wenn das Ziel
// zu sehen ist. Ein kurzer Takt fängt auch Fenster ein, die ohne refresh()
// auf- und zugehen (Forschung, Ausbauen, Übersicht).
const tutor = { timer: null, focusKey: '' };
// Fenster, in denen die Tutorial-Karte als Leiste oben im Fenster weiterläuft.
const TUTOR_INLINE = { 'tech-overlay': '#techClose', 'build-overlay': '#buildClose', 'overview-overlay': '#overviewClose' };

function tutorCtx() {
  return {
    st: app.state, sel: app.sel, pending: app.pending, open: ui.openOverlay(),
    phone: document.documentElement.classList.contains('phone'),
    touch: !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches),
    has: sel => ui.tutorVisible(sel),
    exists: sel => !!document.querySelector(sel),
    cam: render.cameraState()
  };
}

function stopTutor() {
  tutor.last = null;
  tutor.focusKey = '';
  // Ohne laufende Lektion gehört die Karte den Spielhinweisen.
  if (!tutor.timer) return;
  clearInterval(tutor.timer); tutor.timer = null;
  ui.hideTutor();
  render.setTutorMarker(null);
}

function tutorAdvance(t, lesson) {
  t.step++;
  const nx = lesson.steps[t.step];
  t.base = nx ? { round: app.state.round, ...(nx.init ? nx.init(app.state) : {}) } : {};
}

function tutorTick() {
  const st = app.state;
  let t = st && st.tutorial;
  // Spielstände mit dem alten Tutorial (eine lange Schrittliste) laufen frei weiter.
  if (t && !t.lesson) { delete st.tutorial; t = null; }
  const lesson = t && T.lessonById(t.lesson);
  if (!t || !lesson || app.mode !== 'bot' || st.winner || app.reviewing) { stopTutor(); return; }
  if (!tutor.timer) tutor.timer = setInterval(tutorTick, 400);
  const c = tutorCtx();
  tutor.last = null;
  if (t.finished) {
    render.setTutorMarker(null);
    if (c.open && !TUTOR_INLINE[c.open]) { ui.hideTutor(); return; }
    tutor.last = { lesson: lesson.id, finished: true };
    const idx = T.LESSONS.indexOf(lesson), nx = T.LESSONS[idx + 1];
    ui.showTutor({
      head: lesson.title, progress: 1,
      text: `Lektion „${lesson.title}“ geschafft!${nx ? ` Als Nächstes: „${nx.title}“.` : ' Du kennst jetzt alle Lektionen.'}`,
      buttons: [['free', 'Frei weiterspielen'], ['lessons', 'Alle Lektionen'], ...(nx ? [['nextLesson', 'Nächste Lektion', true]] : [])],
      inline: c.open || null
    });
    return;
  }
  let step = lesson.steps[t.step];
  if (myTurn() && !app.busy) {
    while (step && ((step.skip && step.skip(c)) || (step.done && step.done(st, t.base || {}, c)))) {
      tutorAdvance(t, lesson);
      step = lesson.steps[t.step];
      sfx('select');
      persist();
    }
  }
  if (!step) { finishLesson(); return; }
  // Während die KI zieht oder ein Dialog offen ist (Menü, Bestätigung,
  // Belohnung): Karte ausblenden, die Dialoge erklären sich selbst.
  if (!myTurn() || app.busy || (c.open && !TUTOR_INLINE[c.open])) { ui.hideTutor(); render.setTutorMarker(null); return; }

  // Fehlt eine Voraussetzung, zeigt der Schritt erst deren Text.
  let v = step, needIdx = -1;
  (step.need || []).some((n, i) => { if (n.when(c)) { v = n; needIdx = i; return true; } return false; });
  let text = typeof v.text === 'function' ? v.text(c) : v.text;
  let el = (typeof v.el === 'function' ? v.el(c) : v.el) || null;
  let tile = v.tile ? v.tile(st) : null;
  let manual = v === step && !!step.next;
  const closeOpen = () => { text = 'Schließe zuerst dieses Fenster.'; el = TUTOR_INLINE[c.open]; tile = null; manual = false; };
  if (tile && (c.open || !R.isExplored(st, 'player_1', tile[0], tile[1]))) {
    if (c.open) closeOpen();
    else tile = null;
  }
  if (el && !ui.tutorVisible(el)) {
    const node = document.querySelector(el);
    const inOpen = node && c.open && node.closest('#' + c.open);
    if (inOpen) { /* im offenen Fenster, nur weggescrollt: Text bleibt */ } else if (c.open) closeOpen();
    else if (c.phone && node && node.closest('#topbar') && ui.tutorVisible('#moreBtn')) {
      text = `Der Knopf „${node.textContent.trim()}“ liegt unter „Mehr“. Tippe oben rechts auf „Mehr“ (die drei Striche).`; el = '#moreBtn'; manual = false;
    } else { ui.hideTutor(); render.setTutorMarker(null); return; }
  }
  // Kamera einmal pro Schritt zum Feld fahren, dann darf man frei schauen.
  const key = `${lesson.id}:${t.step}:${needIdx}:${tile ? tile.join(',') : ''}`;
  if (key !== tutor.focusKey) {
    tutor.focusKey = key;
    if (tile) render.cameraTo(tile[0], tile[1]);
  }
  render.setTutorMarker(tile);
  tutor.last = { lesson: lesson.id, step: t.step, text, el, tile, manual };
  ui.showTutor({
    head: `${lesson.title} · Schritt ${t.step + 1} von ${lesson.steps.length}`,
    progress: (t.step + 1) / lesson.steps.length,
    text, focus: el, tile, inline: c.open || null,
    buttons: [['skip', 'Tutorial beenden'], ...(manual ? [['next', step.next, true]] : [])]
  });
}

function finishLesson() {
  const t = app.state.tutorial;
  T.markDone(t.lesson);
  t.finished = true;
  persist();
  sfx('promote');
  tutorTick();
}

function onTutor(action) {
  const st = app.state;
  if (action.startsWith('tip')) { onTip(action); return; }
  if (!st || !st.tutorial) return;
  const t = st.tutorial;
  const lesson = T.lessonById(t.lesson);
  if (action === 'next' && lesson && lesson.steps[t.step] && lesson.steps[t.step].next) {
    tutorAdvance(t, lesson);
    if (!lesson.steps[t.step]) { finishLesson(); return; }
  } else if (action === 'skip' || action === 'free') {
    delete st.tutorial;
  } else if (action === 'nextLesson' && lesson) {
    const nx = T.LESSONS[T.LESSONS.indexOf(lesson) + 1];
    if (nx) { startLesson(nx.id); return; }
  } else if (action === 'lessons') {
    ui.showLearn(T.LESSONS, T.doneLessons());
    return;
  }
  persist();
  tutorTick();
}

// --- Spielhinweise ------------------------------------------------------------
// In normalen Partien kurze Hinweise zur Lage, in derselben Karte wie das
// Tutorial. Jeder Hinweis kommt höchstens einmal pro Partie und insgesamt
// höchstens TIP_MAX-mal; abschaltbar im Menü (localStorage `pb_tips`).
const TIP_MAX = 3;
const tips = { gen: null, shown: new Set(), cur: null, techs0: {} };

function tipsOn() {
  try { return localStorage.getItem('pb_tips') !== '0'; } catch (e) { return true; }
}
function tipCounts() {
  try { const v = JSON.parse(localStorage.getItem('pb_tips_seen') || '{}'); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; }
}
function countTip(id) {
  try { const c = tipCounts(); c[id] = (c[id] || 0) + 1; localStorage.setItem('pb_tips_seen', JSON.stringify(c)); } catch (e) { /* ignore */ }
}

const near = (st, p, q, r, d) => st.units.some(u => u.owner === p && hexDistance(u.q, u.r, q, r) <= d);
// Jeder Hinweis: check(st, p) => { text, tile?, el? } oder nichts. Wichtiges zuerst.
const TIPS = [
  { id: 'threat', check: (st, p) => {
    const c = R.threatenedCities(st, p).find(x => !R.unitAt(st, x.q, x.r));
    return c && { text: 'Deine Stadt ist bedroht (roter Ring). Stell eine Einheit hinein, dann verteidigt sie die Stadt.', tile: [c.q, c.r] };
  } },
  { id: 'level', check: (st, p) => {
    const c = R.citiesFor(st, p).find(x => R.pendingLevel(x));
    return c && { text: 'Eine Stadt ist gewachsen. Tippe sie an und such dir eine Belohnung aus.', tile: [c.q, c.r] };
  } },
  { id: 'hurt', check: (st, p) => {
    const u = st.units.find(x => x.owner === p && x.hp <= R.hpCap(x) * 0.4);
    return u && { text: 'Diese Einheit ist schwer verletzt. Zieh sie aus der Reichweite der Gegner und greif nicht an, dann heilt sie zu Rundenbeginn.', tile: [u.q, u.r] };
  } },
  { id: 'village', check: (st, p) => {
    const c = st.cities.find(x => !x.owner && R.isVisible(st, p, x.q, x.r) && near(st, p, x.q, x.r, 4));
    return c && { text: 'Freies Dorf in der Nähe: Zieh mit einer Einheit hinein, dann gehört es dir.', tile: [c.q, c.r] };
  } },
  { id: 'ruin', check: (st, p) => {
    const k = Object.keys(st.ruins || {}).find(key => { const [q, r] = key.split(',').map(Number); return R.isVisible(st, p, q, r) && near(st, p, q, r, 4); });
    return k && { text: 'Eine Ruine: Zieh mit einer Einheit hinein, darin liegt eine Belohnung.', tile: k.split(',').map(Number) };
  } },
  { id: 'enemyCity', check: (st, p) => {
    const c = st.cities.find(x => x.owner && x.owner !== p && R.hostile(st, p, x.owner) && R.isVisible(st, p, x.q, x.r));
    return c && { text: 'Gegnerische Stadt entdeckt. Besiege die Einheit darin und zieh hinein, dann gehört sie dir.', tile: [c.q, c.r] };
  } },
  { id: 'idle', check: (st, p) => {
    if (st.round < 2 || !st.units.some(u => u.owner === p && (u.hasMoved || u.acted))) return null;
    return R.idleUnits(st, p).length && { text: 'Einige Einheiten können noch ziehen. Der Knopf mit dem gelben Punkt springt zu ihnen.', el: '#idleBtn' };
  } },
  { id: 'tech', check: (st, p) => {
    const n = (st.techs[p] || []).length;
    if (tips.techs0[p] == null) tips.techs0[p] = n;
    return st.round >= 3 && n === tips.techs0[p] && st.stars[p] >= 6 && { text: 'Unter „Forschung“ schaltest du neue Einheiten und Gebäude frei.', el: '#techBtn' };
  } },
  { id: 'stars', check: (st, p) => st.round >= 4 && st.stars[p] >= 20 && { text: 'Du hast viele Sterne gespart. Gib sie aus: Einheiten, Forschung oder „Bevölkerung +1“ in einer Stadt.', el: '#treasury' } }
];

function tipView(tip, st, p) {
  const v = tip.check(st, p);
  if (!v) return null;
  if (v.tile && !R.isExplored(st, p, v.tile[0], v.tile[1])) return null;
  if (v.el && !ui.tutorVisible(v.el)) return null;
  return v;
}

function hideTip() {
  if (!tips.cur) return;
  tips.cur = null;
  ui.hideTutor();
  render.setTutorMarker(null);
}

function tipTick() {
  const st = app.state;
  if (!st || st.tutorial) { tips.cur = null; return; }
  if (tips.gen !== app.gen) { tips.gen = app.gen; tips.shown = new Set(); tips.cur = null; tips.techs0 = {}; }
  if (!tipsOn() || !myTurn() || app.reviewing || app.replay || ui.openOverlay()) { hideTip(); return; }
  const p = actAs();
  let tip = tips.cur && TIPS.find(t => t.id === tips.cur.id);
  let v = tip && tipView(tip, st, p);
  if (!v) {
    hideTip();
    const counts = tipCounts();
    for (const t of TIPS) {
      if (tips.shown.has(t.id) || (counts[t.id] || 0) >= TIP_MAX) continue;
      v = tipView(t, st, p);
      if (v) { tip = t; tips.shown.add(t.id); countTip(t.id); sfx('select'); break; }
    }
    if (!v) return;
  }
  tips.cur = { id: tip.id, tile: v.tile || null };
  render.setTutorMarker(v.tile || null);
  ui.showTutor({
    head: 'Hinweis', progress: 0, text: v.text, focus: v.el || null, tile: v.tile || null, tip: true,
    buttons: [['tipOff', 'Hinweise aus'], ...(v.tile ? [['tipShow', 'Zeigen']] : []), ['tipOk', 'OK', true]]
  });
}

function onTip(action) {
  if (action === 'tipShow' && tips.cur && tips.cur.tile) { render.cameraTo(tips.cur.tile[0], tips.cur.tile[1]); return; }
  if (action === 'tipOff') {
    try { localStorage.setItem('pb_tips', '0'); } catch (e) { /* ignore */ }
    ui.markTips();
    ui.toast('Spielhinweise aus. Im Menü unter „Spielen“ kannst du sie wieder anschalten.');
  }
  hideTip();
}

// Lektion auf ihrer eigenen kleinen Übungskarte starten (immer dieselbe Karte).
function startLesson(id) {
  const lesson = T.lessonById(id);
  if (!lesson) return;
  resetLocal('bot');
  const state = R.createGame(lesson.seed, 2, { tribe: 'imperius', aiLevel: 'easy', mapSize: 'small', mapType: 'continents', ai: ['player_2'], turnLimit: null });
  T.prepareLesson(state, lesson);
  state.looks = { player_1: P.lookOf(P.loadProfile()) };
  app.state = state;
  tutor.focusKey = '';
  ui.hideLearn();
  enterLocal();
  persist();
}

// Tages- und Wochen-Herausforderung: Aufbau wie beim Nachprüfen der Punkte
// (actionlog.js), dazu ein Zugprotokoll für die Bestenliste.
function startChallenge(kind) {
  resetLocal('bot');
  const { state, challenge } = L.challengeGame(kind);
  app.state = state;
  app.state.looks = { player_1: P.lookOf(P.loadProfile()) };
  enterLocal();
  persist();
  return challenge;
}

function startDaily() {
  startChallenge('daily');
  ui.toast('Tagesherausforderung: Heute spielen alle dieselbe Karte mit demselben Stamm. Nach 30 Runden zählt die Punktzahl.', 'good');
}

function startMission(id) {
  const m = K.missionById(id);
  if (!m) return;
  const s = m.setup;
  let seed = 0;
  for (const ch of 'mission:' + id) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  startLocal('bot', { count: s.count, tribe: s.tribe, mapSize: s.mapSize, mapType: s.mapType, aiLevel: s.aiLevel, turnLimit: null, seed });
  K.prepareMission(app.state, m);
  persist();
  refresh();
  ui.toast(`Mission „${m.title}“: ${m.goal}`, 'good');
}

// Missionsleiste und Abschluss: geschafft = Sieg mit Sternen.
function missionTick() {
  const st = app.state;
  if (!st || !st.mission || app.mode !== 'bot') { ui.showMission(null); return; }
  const s = K.missionStatus(st);
  if (!s) { ui.showMission(null); return; }
  const m = s.mission;
  const T = I18N.t;
  const par = m.par ? T('2 Sterne bis Runde {n}, 3 bis Runde {m}', { n: m.par[0], m: m.par[1] }) : T(m.starHint || 'Sterne für 3 bzw. 5 Städte am Ende');
  ui.showMission(`<b>${esc2(T(m.title))}</b>: ${esc2(T(m.goal))} (${Math.min(s.have, s.need)}/${s.need}) · ${esc2(par)}`, s.have / s.need);
  // Die letzte Eroberung beendet die Partie schon in den Regeln (checkWinner):
  // Dann zählt die Mission trotzdem, Überlebensmissionen gelten als geschafft.
  const conquered = st.winner === 'player_1' && st.endReason === 'conquest' && st.missionStars == null;
  if ((!st.winner || conquered) && (s.done || (conquered && m.survive))) {
    st.missionStars = s.done ? s.stars : m.stars(st);
    st.winner = 'player_1';
    st.endReason = 'mission';
    R.recordHistory(st, true);
  }
}
const esc2 = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function startWeekly() {
  const ch = startChallenge('weekly');
  ui.toast(`Wochen-Herausforderung „${ch.name}“: ${ch.desc} Nach ${ch.turnLimit} Runden zählt die Punktzahl.`, 'good');
}

// --- KI-Lehrling ------------------------------------------------------------------
// Fragt die KI auf einer Kopie, was sie an Stelle des Spielers täte, und erklärt es.
function coachHint() {
  const st = app.state;
  if (!myTurn()) { ui.toast('Tipps gibt es in deinem Zug'); return; }
  const me = actAs();
  const copy = JSON.parse(JSON.stringify(st));
  R.useMap(copy);
  let step = null;
  try { step = botStep(copy, me); } catch (e) { step = null; }
  // Krieg erklären schlägt der Lehrling nie vor.
  if (step && step.kind === 'war') step = null;
  if (st.daily || st.weekly) ui.toast('Mit Tipps zählt diese Herausforderung nicht für die Bestenliste', 'warn');
  st.coached = true;
  persist();
  const U = t => UNITS[t].name;
  let hint;
  const at = (q, r) => { render.cameraTo(q, r, true); };
  if (!step) hint = { text: 'Nichts Dringendes mehr – du kannst den Zug beenden.', runnable: false };
  else switch (step.kind) {
    case 'attack': {
      const res = R.battleResults(st, R.findUnit(st, step.attacker.id), R.findUnit(st, step.defender.id));
      hint = { text: `Greife mit ${U(step.attacker.type)} den gegnerischen ${U(step.defender.type)} an.`, why: res.damage >= step.defender.hp ? 'Der Angriff besiegt ihn sofort.' : `Das macht ${res.damage} Schaden, der Gegenschlag nur ${res.retaliation}.`, runnable: true };
      app.sel = { kind: 'unit', id: step.attacker.id }; app.panelOpen = false;
      app.pending = { unitId: step.attacker.id, key: step.defender.q + ',' + step.defender.r, kind: 'attack' };
      at(step.defender.q, step.defender.r);
      break;
    }
    case 'move':
      hint = { text: `Ziehe ${U(step.unit.type)} auf das markierte Feld.`, why: 'Die KI rückt so auf ein Ziel zu, erkundet oder schützt eine Stadt.', runnable: true };
      app.sel = { kind: 'unit', id: step.unit.id }; app.panelOpen = false;
      app.pending = { unitId: step.unit.id, key: step.q + ',' + step.r, kind: 'move' };
      at(step.q, step.r);
      break;
    case 'train': hint = { text: `Bilde in dieser Stadt ${U(step.type)} aus.`, why: 'Mehr Einheiten schützen deine Städte und erobern neue.', runnable: true }; app.sel = { kind: 'city', q: step.city.q, r: step.city.r }; at(step.city.q, step.city.r); break;
    case 'buyPop': hint = { text: 'Kaufe in dieser Stadt Bevölkerung.', why: 'Mehr Bevölkerung bringt jede Runde mehr Sterne und Belohnungen.', runnable: true }; app.sel = { kind: 'city', q: step.city.q, r: step.city.r }; at(step.city.q, step.city.r); break;
    case 'improve': hint = { text: `Baue ${IMPROVEMENTS[step.type].name} auf dem markierten Feld.`, why: 'Gebäude bringen dauerhaft mehr Sterne pro Runde.', runnable: true }; app.sel = { kind: 'city', q: step.city.q, r: step.city.r }; at(step.q, step.r); break;
    case 'research': hint = { text: `Erforsche ${TECHS[step.tech].name}.`, why: TECHS[step.tech].desc, runnable: true }; break;
    case 'reward': hint = { text: `Wähle als Belohnung „${CITY_REWARDS[step.choice].name}“.`, why: CITY_REWARDS[step.choice].desc, runnable: true }; at(step.city.q, step.city.r); break;
    case 'settle': hint = { text: 'Gründe mit dem Siedler hier eine Stadt.', runnable: true }; at(step.unit.q, step.unit.r); break;
    case 'upgrade': hint = { text: `Rüste ${U(step.unit.type)} auf.`, runnable: true }; app.sel = { kind: 'unit', id: step.unit.id }; at(step.unit.q, step.unit.r); break;
    case 'trade': hint = { text: 'Handle mit dem Händlerkarren.', why: 'Das bringt sofort Sterne.', runnable: true }; at(step.unit.q, step.unit.r); break;
    case 'hire': hint = { text: 'Wirb im Söldnerlager eine Einheit an.', why: 'So bekommst du eine starke Einheit ohne die passende Technologie.', runnable: true }; at(step.unit.q, step.unit.r); break;
    case 'road': hint = { text: 'Baue einen Weg auf dem markierten Feld.', why: 'Wege verbinden Städte und machen Einheiten schneller.', runnable: true }; at(step.q, step.r); break;
    case 'bridge': hint = { text: 'Baue mit dieser Einheit eine Brücke.', runnable: true }; at(step.unit.q, step.unit.r); break;
    default: hint = { text: 'Die KI hat einen Vorschlag, der sich hier nicht anzeigen lässt.', runnable: false };
  }
  refresh();
  ui.showCoach(hint, () => { ui.showCoach(null); runCoachStep(step); }, () => { ui.showCoach(null); app.pending = null; refresh(); });
}

async function runCoachStep(step) {
  if (!step || !myTurn()) return;
  const st = app.state;
  app.pending = null;
  const unit = u => R.findUnit(st, u.id);
  const city = c => R.cityAt(st, c.q, c.r);
  switch (step.kind) {
    case 'attack': {
      const a = unit(step.attacker), d = unit(step.defender);
      return a && d ? doAttack(a, d) : undefined;
    }
    case 'move': { const u = unit(step.unit); return u ? doMove(u, step.q, step.r) : undefined; }
    case 'train': return doTrain(city(step.city), step.type);
    case 'buyPop': return doBuyPop(city(step.city));
    case 'improve': return doImprove(city(step.city), step.type, step.q, step.r);
    case 'research': return doResearch(step.tech);
    case 'reward': return doChooseReward(city(step.city), step.choice);
    case 'settle': return doFound(unit(step.unit));
    case 'upgrade': return doUpgrade(unit(step.unit));
    case 'trade': return doTrade(unit(step.unit));
    case 'hire': return doHire(unit(step.unit));
    case 'road': return doBuildRoad(step.q, step.r, null);
    case 'bridge': return doBuildBridge(unit(step.unit), step.dir);
  }
}

// --- Wiederholung und Zeitraffer -------------------------------------------------
function showReplay() {
  const rp = app.replay;
  if (!rp) { ui.setReplay(null); return; }
  const f = app.state.replay[rp.index];
  ui.setReplay({ count: app.state.replay.length, index: rp.index, round: f ? f.r : 1, playing: rp.playing, speed: rp.speed });
}

function replayFrame() {
  const rp = app.replay;
  if (!rp) return;
  render.syncBoard(R.replayState(app.state, rp.index), null);
  showReplay();
}

function playReplay() {
  const rp = app.replay;
  if (!rp) return;
  rp.playing = true;
  rp.timer = setInterval(() => {
    if (!app.replay || !app.reviewing) return stopReplay();
    if (rp.index >= app.state.replay.length - 1) { stopReplay(); showReplay(); return; }
    rp.index++;
    replayFrame();
  }, rp.speed);
}

function stopReplay() {
  const rp = app.replay;
  if (!rp) return;
  if (rp.timer) clearInterval(rp.timer);
  rp.timer = null;
  rp.playing = false;
}

function endReview() {
  stopReplay();
  app.replay = null;
  ui.setReplay(null);
  app.reviewing = false;
  ui.setReview(false);
}

// Gemeinsamer Start aller lokalen Partien.
function resetLocal(mode) {
  endReview();
  setUndo(null);
  app.gen++;
  app.mode = mode;
  app.online = false;
  app.gameId = null;
  app.myRole = null;
  app.hasOpponent = true;
  app.sel = null;
  app.pending = null;
  app.busy = false;
  app.idleWarned = null;
  // Der Rundenbericht gehört zur vorigen Partie.
  app.lastReport = null;
}

function startLocal(mode, override = null) {
  resetLocal(mode);
  const settings = { ...ui.getSettings(), ...(override || {}) };
  const count = override && override.count ? override.count : mode === 'bot' ? settings.bots + 1 : settings.humans;
  const tribe = mode === 'bot' ? (override && override.tribe) || ui.getTribe() : null;
  const map = { mapSize: settings.mapSize, mapType: settings.mapType };
  const opts = mode === 'bot'
    ? {
        tribe, stars: settings.stars, turnLimit: settings.turnLimit, aiLevel: settings.aiLevel,
        ai: Array.from({ length: count - 1 }, (_, k) => 'player_' + (k + 2)), ...map
      }
    : { stars: settings.stars, turnLimit: settings.turnLimit, ...map };
  app.state = R.createGame(override && override.seed != null ? override.seed : Math.floor(Math.random() * 2 ** 31), count, opts);
  // Eigenes Aussehen (Kosmetik) für den Menschen gegen die KI.
  if (mode === 'bot') app.state.looks = { player_1: P.lookOf(P.loadProfile()) };
  enterLocal();
  persist();
}

// Schnelle Partie: kleine Karte, ein Gegner, Eroberung. Die erste Partie
// (Karte „Neu hier?“) zusätzlich gegen die leichte KI mit langer Schonfrist.
function startQuick(first = false) {
  startLocal('bot', { count: 2, mapSize: 'small', turnLimit: null, ...(first ? { aiLevel: 'easy' } : {}) });
}

function enterLocal() {
  leaveOnline();
  history.replaceState(null, '', location.pathname);
  ui.hideNews();
  ui.hideMenu();
  ui.hideWinner();
  document.getElementById('copyLinkBtn').classList.add('hidden');
  ui.setInvite({ code: null, canList: false, listed: false });
  render.syncBoard(app.state, viewer());
  focusHome();
  refresh();
}

// Kamera zu Spielbeginn auf die eigene Hauptstadt richten.
function focusHome() {
  const v = viewer();
  if (!app.state || !v) return;
  const cities = R.citiesFor(app.state, v);
  const home = cities.find(c => c.isCapital) || cities[0];
  if (home) render.cameraTo(home.q, home.r);
}

function continueGame() {
  const data = loadGame();
  if (!data) { ui.setContinue(null); ui.toast('Kein Spielstand gefunden', 'warn'); return; }
  resetLocal(data.mode);
  adopt(data.state);
  if (app.mode === 'hotseat') {
    enterLocal();
    ui.showHandover(needName(app.state, app.state.turn), () => { focusHome(); offerReward(); offerDiplomacy(); });
    return;
  }
  enterLocal();
  ui.toast(`Spielstand geladen · Runde ${app.state.round}`, 'good');
  offerReward();
  offerDiplomacy();
  maybeBot();
}

// Admin-Panel: geladenen Spielstand als lokale Partie fortsetzen.
function adminLoad(state) {
  resetLocal(state.ai && state.ai.length ? 'bot' : 'hotseat');
  adopt(state);
  enterLocal();
  persist();
  offerReward();
  maybeBot();
}

async function startOnline() {
  endReview();
  // Während auf den Server gewartet wird, kann ein anderes Spiel starten
  // (Knöpfe sind gesperrt, aber z. B. Neuladen über eine andere Partie):
  // nach jedem await prüfen, ob dieser Aufruf noch der aktuelle ist.
  const gen = ++app.gen;
  const stale = () => app.gen !== gen;
  // Kanal und Zeitgeber der vorigen Partie sofort beenden: sonst prüfte
  // watchStalledAi während des Wartens noch den alten Stand.
  leaveOnline();
  app.mode = 'online';
  app.online = true;
  app.sel = null;
  app.pending = null;
  app.busy = false;
  app.lastReport = null;
  let hashId = location.hash.slice(1);
  app.code = null;
  app.rematchId = null;
  app.listed = false;

  // Kurzer Einladungscode (#K7M2QX) statt der langen ID.
  if (/^[A-Za-z0-9]{6}$/.test(hashId)) {
    const res = await connecting(gen, () => net.codeLookup(hashId));
    if (stale()) return;
    if (res.error || !res.id) { ui.toast(res.error || I18N.t('Partie-Code {a} gehört zu keiner Partie.', { a: hashId.toUpperCase() }), 'warn'); history.replaceState(null, '', location.pathname + location.search); leaveOnline(); showMenu(); return; }
    hashId = res.id;
    history.replaceState(null, '', location.pathname + location.search + '#' + hashId);
  }

  if (hashId) {
    app.gameId = hashId;
    const { match, role, error } = await connecting(gen, () => net.joinMatch(hashId));
    if (stale()) return;
    if (error) { ui.toast(error, 'warn'); leaveOnline(); showMenu(); return; }
    // Laufende Partien sehen nur Mitspieler (sonst ließe sich der Nebel mit
    // einem zweiten Fenster umgehen).
    if (match.hidden) { ui.toast('Diese Partie ist voll und läuft noch. Zuschauen geht erst nach dem Ende.', 'warn'); leaveOnline(); showMenu(); return; }
    if (!validState(match.game_state)) { ui.toast('Dieses Spiel ist beschädigt und kann nicht geladen werden.', 'warn'); leaveOnline(); showMenu(); return; }
    adopt(match.game_state);
    app.myRole = role;
    app.code = match.code || null;
    app.rematchId = match.rematch || null;
    app.listed = !!match.listed;
    app.lastMoveAt = match.last_move_at || null;
    app.hasOpponent = allSeated(match);
    ui.hideMenu();
    render.syncBoard(app.state, viewer());
    focusHome();
    refresh();
    if (!app.myRole) ui.toast('Partie beendet – du siehst sie dir an.');
    // Offene Belohnung oder Friedensangebot gleich beim Öffnen zeigen.
    offerReward();
    offerDiplomacy();
  } else {
    const settings = ui.getSettings();
    const humans = settings.humans;
    const bots = Math.min(settings.onlineBots, 5 - humans);
    const state = R.createGame(Math.floor(Math.random() * 2 ** 31), humans + bots, {
      tribe: ui.getTribe(), stars: settings.stars, turnLimit: settings.turnLimit, aiLevel: settings.aiLevel,
      mapSize: settings.mapSize, mapType: settings.mapType,
      ai: Array.from({ length: bots }, (_, k) => 'player_' + (k + humans + 1))
    });
    const { match, error } = await connecting(gen, () => net.createMatch(state));
    if (stale()) return;
    if (error) { ui.toast(error, 'warn'); leaveOnline(); showMenu(); return; }
    adopt(match.game_state);
    app.myRole = 'player_1';
    app.code = match.code || null;
    app.lastMoveAt = match.last_move_at || null;
    app.hasOpponent = allSeated(match);
    app.gameId = match.id;
    location.hash = match.id;
    ui.hideMenu();
    render.syncBoard(app.state, viewer());
    focusHome();
    refresh();
    ui.toast(app.code ? I18N.t('Spiel erstellt – teile den Link oder den Partie-Code {a}!', { a: app.code }) : 'Spiel erstellt – teile den Link!', 'good');
  }
  document.getElementById('copyLinkBtn').classList.remove('hidden');
  ui.setInvite({ code: app.code, canList: app.myRole === 'player_1' && !app.hasOpponent && !!app.code, listed: app.listed });

  app.channel = net.subscribe(app.gameId, match => {
    if (!app.online || app.gen !== gen) return;
    if (match.last_move_at) app.lastMoveAt = match.last_move_at;
    if (match.game_state && allSeated(match)) app.hasOpponent = true;
    if (app.hasOpponent) ui.setInvite({ code: app.code, canList: false, listed: false });
    // Ein Mitspieler hat die Revanche angelegt.
    if (match.rematch && match.rematch !== app.rematchId) {
      app.rematchId = match.rematch;
      ui.setRematch(true);
      if (app.myRole) ui.toast('Revanche angeboten – im Ergebnis auf „Zur Revanche“ tippen.', 'good');
    }
    // Nur echte Neuerungen übernehmen. Das Echo des eigenen Zuges (gleiche
    // rev) würde den Stand durch eine identische Kopie ersetzen und offene
    // Panels/Dialoge auf verwaiste Objekte zeigen lassen.
    if (!validState(match.game_state)) return;
    if ((match.game_state.rev || 0) > (app.state?.rev || 0)) {
      const wasMine = myTurn();
      announceHanded(app.state, match.game_state);
      adopt(match.game_state);
      app.busy = false;
      app.botDriver = false;
      render.syncBoard(app.state, viewer());
      if (!wasMine && myTurn()) { notifyTurn(); offerReward(); offerDiplomacy(); }
      checkWinnerUI();
    }
    refresh();
    watchStalledAi();
  });
  app.stallTimer = setInterval(watchStalledAi, 20000);
  if (P.notifyEnabled()) syncPush(true);
}

// Serveranfrage beim Verbinden: Menüknöpfe sperren und „Verbinde …“ zeigen,
// bis die Antwort da ist (oder nach der Zeitgrenze in net.js).
async function connecting(gen, request) {
  app.connecting = gen;
  ui.setConnecting(true);
  if (document.getElementById('menu-overlay').classList.contains('hidden')) ui.toast('Verbinde …');
  try {
    return await request();
  } finally {
    if (app.connecting === gen) { app.connecting = null; ui.setConnecting(false); }
  }
}

// Online-Partie verlassen (Menü, lokales Spiel): Kanal und Zeitgeber aufräumen.
function leaveOnline() {
  clearInterval(app.stallTimer);
  clearTimeout(app.saveRetry);
  if (app.channel) {
    try { net.unsubscribe(app.channel); } catch (e) { /* ignore */ }
    app.channel = null;
  }
  app.online = false;
  app.botDriver = false;
}

// Eine KI ist dran, aber das Gerät, das sie rechnet, meldet sich seit über
// zwei Minuten nicht (Tab geschlossen): dann rechnet dieses Gerät sie weiter.
// Der Server lässt das erst nach zwei Minuten zu; kommen zwei Geräte
// gleichzeitig, gewinnt das schnellere, das andere lädt den neuen Stand.
function watchStalledAi() {
  const st = app.state;
  if (!app.online || !st || st.winner || st.abandoned || app.busy || app.botDriver) return;
  if (!app.myRole || R.isBot(st, app.myRole) || !R.isBot(st, st.turn) || !app.hasOpponent) return;
  const t = Date.parse(app.lastMoveAt || '');
  if (!t || Date.now() - t < 125000) return;
  app.botDriver = true;
  maybeBot();
}

// Hinweis, wenn ein Stamm an die KI ging (Aufgeben, Zeit abgelaufen).
function announceHanded(before, after) {
  const was = (before && before.handed) || {};
  for (const [role, why] of Object.entries(after.handed || {})) {
    if (was[role]) continue;
    const name = role === app.myRole ? 'Dein Stamm' : needName(after, role);
    ui.toast(why === 'resign' ? `${name} hat aufgegeben – die KI übernimmt.`
      : why === 'timeout' ? `${name} hat 24 Stunden nicht gezogen – die KI übernimmt.`
      : `Freier Platz: ${needName(after, role)} spielt jetzt die KI.`, 'warn');
  }
}

// Stamm an die KI geben (Aufgeben, freier Platz, Abwesender).
async function handToAi(role) {
  const gen = app.gen;
  const res = await net.handToAi(app.gameId, role);
  if (app.gen !== gen) return;
  if (res.error) { ui.toast(res.error, 'warn'); return; }
  const st = res.match.game_state;
  if (!validState(st)) return;
  announceHanded(app.state, st);
  adopt(st);
  app.lastMoveAt = res.match.last_move_at || app.lastMoveAt;
  app.hasOpponent = allSeated(res.match);
  app.sel = null;
  render.syncBoard(app.state, viewer());
  ui.hideMenu();
  refresh();
  // Ist der übergebene Stamm gerade dran, rechnet dieses Gerät die KI.
  if (role !== app.myRole && R.isBot(app.state, app.state.turn)) { app.botDriver = true; maybeBot(); }
  else watchStalledAi();
}

// Knöpfe im Menü einer laufenden Online-Partie: Aufgeben, freie Plätze und
// Abwesende an die KI geben.
function onlineActions() {
  const st = app.state;
  if (!app.online || !st || st.winner || st.abandoned || !app.myRole || R.isBot(st, app.myRole)) return [];
  const acts = [];
  const humans = st.players.filter(p => !R.isBot(st, p));
  if (!app.hasOpponent && app.joined) {
    for (const p of humans) if (!app.joined.includes(p)) acts.push({ label: `Freien Platz mit KI füllen (${needName(st, p)})`, role: p });
  }
  const t = Date.parse(app.lastMoveAt || '');
  if (app.hasOpponent && st.turn !== app.myRole && humans.includes(st.turn) && t && Date.now() - t > 24 * 3600000) {
    acts.push({ label: `${needName(st, st.turn)} ist seit 24 Stunden weg: an die KI geben`, role: st.turn });
  }
  acts.push({ label: 'Aufgeben', role: app.myRole, resign: true });
  return acts;
}

function onOnlineAction(act) {
  const text = act.resign
    ? 'Wirklich aufgeben? Dein Stamm wird ab sofort von der KI gespielt, das lässt sich nicht rückgängig machen.'
    : act.label + '? Das lässt sich nicht rückgängig machen.';
  ui.showConfirm(text, () => handToAi(act.role), { yes: act.resign ? 'Aufgeben' : 'An die KI geben' });
}

async function loadMyMatches() {
  // Nie online gespielt: nichts fragen (kein Aufruf beim Seitenaufruf).
  if (!net.playedOnline()) { ui.renderMyMatches([]); return; }
  ui.renderMyMatches(null);
  // Menü schnell mehrmals geöffnet: nur die letzte Antwort zeigen.
  const ask = app.matchesAsk = (app.matchesAsk || 0) + 1;
  const res = await net.myMatches();
  if (ask !== app.matchesAsk) return;
  if (res.error || !Array.isArray(res.data)) { ui.renderMyMatches([]); return; }
  const list = res.data.map(m => ({
    ...m,
    me: m.role,
    open: !m.winner && !m.abandoned,
    waiting: (m.humans || []).some(h => !(m.joined || []).includes(h)),
    myTurn: !m.winner && !m.abandoned && m.turn === m.role && !(m.ai || []).includes(m.role) && (m.humans || []).every(h => (m.joined || []).includes(h)),
    turnName: m.turn ? (R.tribeName({ tribes: m.tribes || {} }, m.turn) || NAMES[m.turn]) : ''
  }));
  ui.renderMyMatches(list);
  setTurnBadge(list.filter(m => m.myTurn).length);
}

// Zahl am App-Symbol (installierte Web-App): Partien, in denen du dran bist.
function setTurnBadge(n) {
  app.turnBadge = Math.max(0, n);
  try {
    const nav = /** @type {any} */ (navigator);
    if (app.turnBadge && nav.setAppBadge) nav.setAppBadge(app.turnBadge).catch(() => {});
    else if (nav.clearAppBadge) nav.clearAppBadge().catch(() => {});
  } catch (e) { /* nicht unterstützt */ }
}

function openMatch(id) {
  if (app.online && app.gameId === id) { ui.hideMenu(); return; }
  history.replaceState(null, '', location.pathname + location.search + '#' + id);
  startOnline();
}

// Haben alle menschlichen Plätze einen Spieler? (Öffentliche Antwort der
// Datenbank: `joined`; Realtime liefert die Zeile mit `seats`; ältere Server
// kennen nur player_2.)
function allSeated(match) {
  const st = match.game_state || app.state;
  if (!st) return !!match.player_2;
  const humans = (st.players || []).filter(p => !(st.ai || []).includes(p));
  const joined = Array.isArray(match.joined) ? match.joined
    : match.seats && typeof match.seats === 'object' ? Object.keys(match.seats)
    : [match.player_1 ? 'player_1' : null, match.player_2 ? 'player_2' : null].filter(Boolean);
  app.joined = joined;
  app.seated = humans.filter(h => joined.includes(h)).length;
  app.humanSeats = humans.length;
  return humans.every(h => joined.includes(h));
}

// --- Online: Bescheid geben, wenn man am Zug ist ----------------------------------
const BASE_TITLE = document.title;
function notifyTurn() {
  sfx('promote');
  if (!document.hidden) { ui.toast('Du bist am Zug', 'good'); return; }
  setTurnBadge((app.turnBadge || 0) + 1);
  // Im Hintergrund: Tab-Titel blinkt, dazu eine Mitteilung, wenn erlaubt.
  let on = false;
  clearInterval(app.titleBlink);
  app.titleBlink = setInterval(() => { on = !on; document.title = on ? 'Du bist am Zug – Poly Battle' : BASE_TITLE; }, 1000);
  try {
    if (P.notifyEnabled() && 'Notification' in window && Notification.permission === 'granted') {
      const n = new Notification('Poly Battle', { body: `Du bist am Zug (Runde ${app.state.round})`, tag: 'pb-turn' });
      n.onclick = () => { window.focus(); n.close(); };
    }
  } catch (e) { /* manche Browser erlauben Mitteilungen nur für installierte Web-Apps */ }
}
document.addEventListener('visibilitychange', () => {
  // Zurück im Tab: die Markierung für diese Partie wieder abziehen.
  if (!document.hidden && app.titleBlink) { clearInterval(app.titleBlink); app.titleBlink = null; document.title = BASE_TITLE; setTurnBadge((app.turnBadge || 1) - 1); }
});

// Revanche nach einer Online-Partie: gleiche Einstellungen, so viele
// menschliche Plätze wie besetzt waren, neue Karte. Gibt es schon eine
// Revanche, tritt der Server uns ihr bei.
async function onlineRematch() {
  const st = app.state;
  const oldId = app.gameId;
  const humans = Math.max(2, (app.joined || []).length || st.players.length - (st.ai || []).length);
  const bots = Math.max(0, st.players.length - humans);
  const state = R.createGame(Math.floor(Math.random() * 2 ** 31), humans + bots, {
    tribe: ui.getTribe(), stars: ui.getSettings().stars, turnLimit: st.turnLimit, aiLevel: st.aiLevel,
    mapSize: st.mapSize, mapType: st.mapType,
    ai: Array.from({ length: bots }, (_, k) => 'player_' + (k + humans + 1))
  });
  const gen = app.gen;
  const res = await connecting(gen, () => net.rematch(oldId, state));
  if (app.gen !== gen) return;
  if (res.error) { ui.toast(res.error, 'warn'); return; }
  history.replaceState(null, '', location.pathname + location.search + '#' + res.match.id);
  await startOnline();
  if (res.role === 'player_1' && app.online) ui.toast('Revanche angelegt – deine Mitspieler sehen sie im Ergebnis der alten Partie.', 'good');
}

// Partie in die Liste offener Partien stellen oder herausnehmen.
async function toggleListed() {
  if (!app.online || !app.gameId) return;
  const want = !app.listed;
  const res = await net.setListed(app.gameId, want);
  if (res.error) { ui.toast(res.error, 'warn'); return; }
  app.listed = !!res.data;
  ui.setInvite({ code: app.code, canList: true, listed: app.listed });
  ui.toast(app.listed ? 'Partie steht in der Liste offener Partien.' : 'Partie aus der Liste genommen.', 'good');
}

// Offene Partien anzeigen (nur auf Knopfdruck: sonst ginge beim Öffnen des
// Menüs eine Anfrage an den Server).
async function showOpenMatches() {
  ui.renderOpenMatches(null);
  const res = await net.openMatches();
  if (res.error || !Array.isArray(res.data)) { ui.renderOpenMatches([], res.error || 'Keine Verbindung zum Server.'); return; }
  ui.renderOpenMatches(res.data);
}

function joinByCode(code) {
  const c = String(code || '').toUpperCase().replace(/[\s-]/g, '');
  if (!/^[A-Z0-9]{6}$/.test(c)) { ui.toast('Ein Partie-Code hat 6 Zeichen.', 'warn'); return; }
  history.replaceState(null, '', location.pathname + location.search + '#' + c);
  startOnline();
}

async function copyLink() {
  // Kurzer Link mit Code, wenn die Partie einen hat.
  const link = app.code ? location.origin + location.pathname + '#' + app.code : location.href;
  try {
    await navigator.clipboard.writeText(link);
    ui.toast('Link kopiert!', 'good');
  } catch (e) {
    prompt('Link zum Teilen:', link);
  }
}

// Ohne Browserspeicher (privates Fenster, gesperrte Website-Daten) geht der
// Spielstand beim Neuladen verloren: einmal im Menü darauf hinweisen.
function storageWorks() {
  try {
    const k = 'pb_storage_test';
    localStorage.setItem(k, '1');
    const ok = localStorage.getItem(k) === '1';
    localStorage.removeItem(k);
    return ok;
  } catch (e) {
    return false;
  }
}

// Aktionen der Oberfläche (Knöpfe, Dialoge, Tastenkürzel) für ui.initUI.
function uiHandlers() {
  return {
    onOpenTech: () => { if (app.state) ui.openTech(app.state, ctx()); },
    onResearch: doResearch,
    onEndTurn: doEndTurn,
    onTrain: doTrain,
    onBuyPop: doBuyPop,
    onImprove: doImprove,
    onFound: doFound,
    onBuildBridge: doBuildBridge,
    onLoadCargo: doLoadCargo,
    onUpgrade: doUpgrade,
    onTrade: doTrade,
    onHire: doHire,
    onCoach: coachHint,
    onUnloadCargo: doUnloadCargo,
    onBuildRoad: doBuildRoad,
    onJump: (q, r) => render.cameraTo(q, r, true),
    onDestroyBridge: doDestroyBridge,
    onDisband: doDisband,
    onNextIdle: nextIdle,
    onSelectCity: (q, r) => { app.sel = { kind: 'city', q, r }; sfx('select'); refresh(); },
    onSelectUnit: id => { if (R.findUnit(app.state, id)) { selectUnit(id, true); sfx('select'); refresh(); } },
    onUnitDetails: toggleDetails,
    onCamera: cmd => {
      if (cmd === 'rotL') render.rotateCamera(-1);
      else if (cmd === 'rotR') render.rotateCamera(1);
      else if (cmd === 'tiltUp') render.tiltCamera(-1);
      else if (cmd === 'tiltDown') render.tiltCamera(1);
      else if (cmd === 'danger') toggleDanger();
      else if (cmd === 'undo') doUndo();
      else render.resetCamera();
    },
    onHotkey: key => {
      if (!app.state) return;
      if (key === 'next') nextIdle();
      else if (key === 'end') { if (myTurn()) doEndTurn(); }
      else if (key === 'tech') ui.openTech(app.state, ctx());
      else if (key === 'overview') ui.showOverview(app.state, overviewCtx());
      else if (key === 'details') toggleDetails();
      else if (key === 'home') focusHome();
      else if (key === 'report') showLastReport();
      else if (key === 'sound') { setMuted(!isMuted()); ui.setSoundIcon(isMuted()); }
      else if (key === 'deselect') { app.sel = null; refresh(); }
      else if (key === 'panL') render.panCamera(-1, 0);
      else if (key === 'panR') render.panCamera(1, 0);
      else if (key === 'panU') render.panCamera(0, 1);
      else if (key === 'panD') render.panCamera(0, -1);
      else if (key === 'zoomIn') render.zoomCamera(0.8);
      else if (key === 'zoomOut') render.zoomCamera(1.25);
    },
    onToggleSound: () => { setMuted(!isMuted()); ui.setSoundIcon(isMuted()); if (!isMuted()) sfx('select'); },
    onOfferPeace: doOfferPeace,
    onDeclareWar: doDeclareWar,
    onRespondPeace: doRespondPeace,
    onChooseReward: doChooseReward,
    onClosePanel: () => { app.sel = null; refresh(); },
    onOpenOverview: () => { if (app.state) ui.showOverview(app.state, overviewCtx()); },
    onShowReport: () => { ui.hideOverview(); if (app.lastReport) ui.showNews(app.lastReport); },
    onCloseOverview: () => ui.hideOverview(),
    onFocusUnit: id => {
      const u = R.findUnit(app.state, id);
      if (!u) return;
      ui.hideOverview();
      selectUnit(u.id);
      render.cameraTo(u.q, u.r, true);
      refresh();
    },
    onFocusCity: (q, r) => {
      ui.hideOverview();
      app.sel = { kind: 'city', q, r };
      render.cameraTo(q, r, true);
      refresh();
    },
    onMenu: () => showMenu(),
    onChooseName: chooseName,
    onProfileCode: profileCodeDialog,
    onBoard: showBoard,
    onLook: (cat, id) => {
      const profile = P.loadProfile();
      if (!P.cosmeticUnlocked(profile, cat, id)) return;
      profile.look = { ...(profile.look || {}), [cat]: id };
      P.saveProfile(profile);
      ui.renderLooks(profile, P.COSMETICS, P.cosmeticUnlocked, P.cosmeticHint, P.lookOf(profile));
      const me = viewer();
      if (app.state && me && app.mode !== 'hotseat') {
        app.state.looks = { ...(app.state.looks || {}), [me]: P.lookOf(profile) };
        render.syncBoard(app.state, viewer());
        persist();
      }
      sfx('select');
    },
    onRestart: () => { endReview(); ui.hideWinner(); showMenu(); },
    onReview: on => {
      if (!app.state) return;
      app.reviewing = on;
      app.sel = null;
      ui.setReview(on);
      ui.hidePanel();
      stopReplay();
      const frames = (app.state.replay || []).length;
      app.replay = on && frames >= 2 ? { index: frames - 1, playing: false, speed: (app.replay && app.replay.speed) || 550, timer: null } : null;
      render.syncBoard(app.state, viewer());
      showReplay();
      if (on) render.resetCamera();
      refresh();
    },
    onReplay: (cmd, value) => {
      const rp = app.replay;
      if (!rp || !app.reviewing) return;
      const last = app.state.replay.length - 1;
      if (cmd === 'seek') { stopReplay(); rp.index = value; replayFrame(); }
      else if (cmd === 'speed') { rp.speed = value; if (rp.playing) { stopReplay(); playReplay(); } else showReplay(); }
      else if (cmd === 'toggle') {
        if (rp.playing) stopReplay();
        else { if (rp.index >= last) rp.index = 0; replayFrame(); playReplay(); }
        showReplay();
      }
    },
    onShare: async () => {
      const st = app.state;
      if (!st) return;
      const me = app.mode === 'online' ? app.myRole : app.mode === 'bot' ? 'player_1' : null;
      const won = st.winner && st.winner === me;
      const headline = me ? (won ? 'Sieg!' : 'Besiegt') : `${needName(st, st.winner)} gewinnt`;
      const pts = me ? (st.finalScores && st.finalScores[me] != null ? st.finalScores[me] : R.score(st, me)) : null;
      const text = me
        ? (won ? `Ich habe Poly Battle als ${needName(st, me)} in Runde ${st.round} gewonnen` : `Ich habe als ${needName(st, me)} ${st.round} Runden in Poly Battle durchgehalten`) + ` – ${pts} Punkte${st.daily ? ` in der Tagesherausforderung ${st.daily.split('-').reverse().join('.')}` : st.weekly ? ` in der Wochen-Herausforderung, Woche ${Number(st.weekly.split('-W')[1])}` : ''}. Schaffst du mehr?`
        : `${needName(st, st.winner)} hat Poly Battle in Runde ${st.round} gewonnen.`;
      // Kurzer Verlauf der eigenen Platzierung als Kästchenreihe (verrät keine Karte).
      const strip = me ? P.rankStrip(st, me) : '';
      const shareText = I18N.tx(text) + (strip ? '\n' + strip : '');
      let photo = null;
      try { photo = render.snapshotMap(st, 2160, 1240); } catch (e) { photo = null; }
      // Danach wieder die normale Sicht (mit Nebel, außer in der Kartenansicht).
      render.syncBoard(st, viewer());
      const res = await shareResult(st, me, headline, shareText, photo);
      if (res === 'geladen') ui.toast('Bild gespeichert, Text in die Zwischenablage kopiert', 'good');
      else if (res === 'fehler') ui.toast('Bild konnte nicht erstellt werden', 'warn');
    },
    onRetry: easier => {
      const st = app.state;
      ui.hideWinner();
      if (!st) return showMenu();
      if (app.mode === 'online' && app.myRole && (st.winner || st.abandoned)) return onlineRematch();
      // Dieselbe Mission, Herausforderung oder Lektion noch einmal statt einer freien Partie.
      if (st.mission) return startMission(st.mission);
      if (st.daily) return startDaily();
      if (st.weekly) return startWeekly();
      if (st.tutorial && st.tutorial.lesson) return startLesson(st.tutorial.lesson);
      const levels = ['easy', 'normal', 'hard'];
      let aiLevel = st.aiLevel || 'normal', count = st.players.length;
      if (easier === 'harder') {
        aiLevel = levels[Math.min(levels.length - 1, levels.indexOf(aiLevel) + 1)];
        startLocal('bot', { count, aiLevel, tribe: st.tribes && st.tribes.player_1, mapSize: st.mapSize, mapType: st.mapType, turnLimit: st.turnLimit });
        ui.toast(`Neues Spiel auf ${AI_LEVELS[aiLevel].label}`, 'good');
        return;
      }
      // Leichter: erst die Stufe senken, dann einen Gegner weniger.
      if (easier) { if (aiLevel !== 'easy') aiLevel = levels[levels.indexOf(aiLevel) - 1]; else count = Math.max(2, count - 1); }
      startLocal('bot', { count, aiLevel, tribe: st.tribes && st.tribes.player_1, mapSize: st.mapSize, mapType: st.mapType, turnLimit: st.turnLimit });
      if (easier) ui.toast(`Neues Spiel: ${AI_LEVELS[aiLevel].label}, ${count - 1} Gegner`, 'good');
    },
    onContinue: continueGame,
    onMode: mode => mode === 'online' ? startOnline() : mode === 'tutorial' || mode === 'learn' ? ui.showLearn(T.LESSONS, T.doneLessons()) : mode === 'daily' ? startDaily() : mode === 'weekly' ? startWeekly() : mode.startsWith('mission:') ? startMission(mode.slice(8)) : mode === 'quick' || mode === 'first' ? startQuick(mode === 'first') : startLocal(mode),
    onTutor,
    onLesson: startLesson,
    onOnlineAction,
    onOpenMatch: openMatch,
    onNotify: on => syncPush(on),
    onOpenList: showOpenMatches,
    onJoinCode: joinByCode,
    onToggleListed: toggleListed,
    onNewsSeen: markNewsSeen
  };
}

function boot() {
  window.pbBooted = true;
  I18N.startDom();
  // Musik erst nach der ersten Berührung oder Taste (Autoplay-Regeln der Browser).
  const startMusic = () => { music.startMusic(); window.removeEventListener('pointerdown', startMusic); window.removeEventListener('keydown', startMusic); };
  window.addEventListener('pointerdown', startMusic);
  window.addEventListener('keydown', startMusic);
  // Englische Datenschutzseite für englische Oberfläche.
  if (I18N.getLang() === 'en') document.querySelectorAll('a[href="datenschutz.html"]').forEach(a => a.setAttribute('href', 'privacy.html'));
  registerOffline();
  if (!storageWorks()) document.getElementById('storage-warn')?.classList.remove('hidden');
  const canvas = document.getElementById('gameCanvas');
  const ok = render.initRender(canvas, { onPick: onHexPick });
  if (!ok) {
    ui.setStatus('WebGL steht nicht zur Verfügung – 3D-Ansicht nicht möglich.');
    return;
  }

  ui.initUI(uiHandlers());

  document.getElementById('copyLinkBtn').addEventListener('click', copyLink);
  ui.setSoundIcon(isMuted());
  render.initMinimap(document.getElementById('minimap'), ([q, r]) => render.cameraTo(q, r));

  AP.initAdmin({
    app: () => app,
    viewer,
    toast: ui.toast,
    // Online: Änderungen sofort an den Server (nur im eigenen Zug möglich).
    persist: () => { if (app.online) saveOnline(); else persist(); },
    myTurn,
    playerName: needName,
    redraw: () => { app.sel = null; render.syncBoard(app.state, viewer()); refresh(); },
    invalidateBoard: render.invalidateBoard,
    ai: { botStep, applyStep },
    validState,
    loadState: adminLoad,
    offerReward,
    showReport: showLastReport,
    askCode: onSave => ui.askName('', onSave, { title: 'Admin-Passwort', max: 200, ok: 'Freischalten', text: 'Nur für den Entwickler: Passwort eingeben, um das Admin-/Kreativ-Panel freizuschalten.' }),
    profileChanged: () => { if (!document.getElementById('menu-overlay').classList.contains('hidden')) showMenu(); },
    setPicking: on => document.body.classList.toggle('adm-picking', on)
  });

  // #admin am Ende der Adresse öffnet die Code-Abfrage (statt eines Online-Spiels).
  if (location.hash === '#admin') {
    history.replaceState(null, '', location.pathname + location.search);
    showMenu();
    AP.open();
  } else if (location.hash.length > 1) startOnline();
  else showMenu();
  // Auch bei schon offener Seite (Browser lädt bei geändertem # nicht neu).
  window.addEventListener('hashchange', () => {
    if (location.hash !== '#admin') return;
    history.replaceState(null, '', location.pathname + location.search);
    AP.open();
  });

  // Ohne Verbindung beendete Bestenlisten-Partien nachreichen.
  retryScores();
  window.addEventListener('online', retryScores);

  window.__pb = { app, notifyTurn, project: render.project, R, botStep, sync: () => { render.syncBoard(app.state, viewer()); refresh(); }, cam: render.debugCamera, tutor: () => tutor.last };
}

// --- Push "Du bist am Zug" -----------------------------------------------------
// Mit der Einstellung „Mitteilung, wenn du online am Zug bist“ meldet sich der
// Browser beim Push-Dienst an (nur wer schon online gespielt hat und
// Mitteilungen erlaubt). Ausschalten meldet ab und löscht das Abo auf dem Server.
const b64uBytes = s => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, c => c.charCodeAt(0));
};

async function swReady(ms = 4000) {
  if (!('serviceWorker' in navigator)) return null;
  return Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(() => r(null), ms))]);
}

async function syncPush(on = P.notifyEnabled()) {
  try {
    if (!('PushManager' in window) || !('Notification' in window)) return false;
    const reg = /** @type {any} */ (await swReady());
    if (!reg || !reg.pushManager) return false;
    let sub = await reg.pushManager.getSubscription();
    if (!on) {
      if (sub) { await net.pushUnsubscribe(sub.endpoint); await sub.unsubscribe(); }
      try { localStorage.removeItem('pb_push'); } catch (e) { /* ignore */ }
      return false;
    }
    if (!net.playedOnline() || Notification.permission !== 'granted') return false;
    if (!sub) {
      const k = await net.pushKey();
      if (k.error || !k.data || !k.data.key) return false;
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(k.data.key) });
    }
    const j = sub.toJSON();
    const mark = j.endpoint + '|' + I18N.getLang();
    let known = null;
    try { known = localStorage.getItem('pb_push'); } catch (e) { known = null; }
    if (known !== mark) {
      const r = await net.pushSubscribe(j, I18N.getLang());
      if (r.error) return false;
      try { localStorage.setItem('pb_push', mark); } catch (e) { /* ignore */ }
    }
    return true;
  } catch (e) {
    return false;
  }
}

// Offline spielen: der Service Worker hält die Dateien des Spiels vor.
// Nur über http(s), nicht in Tests mit ?nosw.
function registerOffline() {
  try {
    if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol) || /[?&]nosw\b/.test(location.search)) return;
    navigator.serviceWorker.register('sw.js').catch(() => { /* ohne Offline-Modus weiter */ });
    // Push-Mitteilung angetippt, Spiel war schon offen: die Partie öffnen.
    navigator.serviceWorker.addEventListener('message', e => {
      const d = e.data;
      if (!d || d.type !== 'pb-open' || typeof d.url !== 'string') return;
      const id = new URL(d.url, location.href).hash.slice(1);
      if (/^[0-9a-f-]{36}$/i.test(id)) openMatch(id);
    });
  } catch (e) { /* ignorieren */ }
}

boot();
