// @ts-check
import {
  MAP_W, MAP_H, MAX_POP, START_STARS, BASE_CITY_POP,
  TERRAIN, UNITS, TECHS, UNIT_ORDER, COLORS, VISION, ACCELERATOR,
  DEF_BONUS, researchCost, TRIBES, TRIBE_POOL, tribeColor, hasAbility,
  RESOURCES, IMPROVEMENTS, REWARD_CHOICES, RUIN_REWARDS, RUIN_STARS,
  AI_LEVELS, SCORE, BRIDGE, DISBAND_REFUND, setMapSize, MAP_SIZES, MAP_TYPES,
  PERK_DISCOUNT, VETERAN_KILLS, VETERAN_HP, LIGHTHOUSE, TECH_BONUS, MONUMENTS, MONUMENT_POP, ROAD, BOUNTY, UPGRADES, PERSONAS,
  LANDSCAPE, BANNER_ATK, RANGER_FOREST_ATK, MERC, own
} from './config.js';
import { hk, inBounds, neighbors, hexDistance, forEachHex, DIRS } from './hex.js';

/** @typedef {import('../types/state.js').GameState} GameState */
/** @typedef {import('../types/state.js').Unit} Unit */
/** @typedef {import('../types/state.js').City} City */
/** @typedef {import('../types/state.js').PlayerId} PlayerId */

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const idx = (q, r) => r * MAP_W + q;
export const maxHp = type => UNITS[type].hp;

// Lebens-Obergrenze einer konkreten Einheit: eingeschiffte Einheiten behalten
// die ihres Landtyps, Veteranen haben mehr.
export function hpCap(u) {
  return UNITS[u.carry || u.type].hp + (u.vet ? VETERAN_HP : 0);
}

// Die Kartengröße der Partie aktivieren (beim Erstellen, Laden, Beitreten).
export function useMap(state) {
  const size = own(MAP_SIZES, state.mapSize) || MAP_SIZES.normal;
  setMapSize(state.mapW || size.w, state.mapH || size.h);
}

// --- Stammes-Fähigkeiten ------------------------------------------------------

export function perkOf(state, player) {
  const t = tribeOf(state, player);
  return t && t.perk ? t.perk.id : null;
}

// Summe eines Technologie-Bonus (TECH_BONUS) über alle erforschten Technologien, z. B.
// techBonus(state, p, 'move', 'rider').
export function techBonus(state, player, kind, type = null) {
  let sum = 0;
  for (const t of (state.techs && state.techs[player]) || []) {
    const b = own(TECH_BONUS, t) && TECH_BONUS[t][kind];
    if (b == null) continue;
    sum += type == null ? b : (b[type] || 0);
  }
  return sum;
}

export function unitCost(state, player, type) {
  let cost = UNITS[type].cost;
  const perk = perkOf(state, player);
  if (perk && PERK_DISCOUNT[perk] === type) cost -= 1;
  return Math.max(1, cost);
}

export function defenseOf(state, unit) {
  let d = UNITS[unit.type].def;
  if (unit.owner && perkOf(state, unit.owner) === 'legion') {
    const c = cityAt(state, unit.q, unit.r);
    if (c && c.owner === unit.owner) d += 1;
  }
  return d;
}

// Reichweite einer Einheit (Langbogen: Bogenschützen schießen aus dem Wald 1 weiter).
export function rangeOf(state, unit) {
  const base = UNITS[unit.type].range;
  if (unit.type === 'archer' && unit.owner && perkOf(state, unit.owner) === 'longbow' && terrainAt(state, unit.q, unit.r) === 'forest') return base + 1;
  return base;
}

export function improvementCost(state, player, type) {
  const def = own(IMPROVEMENTS, type);
  if (!def || def.monument) return def ? def.cost : 0;
  return Math.max(1, def.cost - (player ? techBonus(state, player, 'buildDiscount') : 0));
}

export function attackOf(state, unit) {
  let a = UNITS[unit.type].atk + (unit.owner ? techBonus(state, unit.owner, 'atk', unit.type) : 0);
  if (!a) return a;
  // Waldläufer schlagen aus der Deckung des Waldes härter zu.
  if (hasAbility(unit.type, 'ranger') && terrainAt(state, unit.q, unit.r) === 'forest') a += RANGER_FOREST_ATK;
  if (unit.owner && underBanner(state, unit)) a += BANNER_ATK;
  return a;
}

// Steht ein eigener Bannerträger direkt neben der Einheit? (Er selbst zählt nicht.)
export function underBanner(state, unit) {
  if (unit.q == null || !state.units) return false;
  return neighbors(unit.q, unit.r).some(([q, r]) => {
    const b = unitAt(state, q, r);
    return b && b !== unit && b.owner === unit.owner && hasAbility(b.type, 'banner');
  });
}

// --- Diplomatie ---------------------------------------------------------------
// Frieden zwischen zwei Stämmen: kein Angriff, kein Betreten der Städte des
// anderen, keine Kontrollzone. Frieden braucht die Technologie Diplomatie.

const pairKey = (a, b) => (a < b ? a + '|' + b : b + '|' + a);

export function atPeace(state, a, b) {
  if (!a || !b || a === b || !state.peace) return false;
  // Ohne Friedensschlüsse gar nicht erst den Paarschlüssel bauen: hostile()
  // läuft in Kontrollzone und KI sehr oft.
  for (const _ in state.peace) return state.peace[pairKey(a, b)] != null;
  return false;
}

// Feind = anderer Besitzer, mit dem kein Frieden herrscht (neutral zählt mit).
export function hostile(state, a, b) {
  return a !== b && !atPeace(state, a, b);
}

export function hasMet(state, a, b) {
  return !!(state.met && state.met[a] && state.met[a].includes(b));
}

function meet(state, a, b) {
  if (!a || !b || a === b) return;
  if (!state.met) state.met = {};
  for (const [x, y] of [[a, b], [b, a]]) {
    const list = state.met[x] || (state.met[x] = []);
    if (!list.includes(y)) list.push(y);
  }
}

export function pendingOffer(state, from, to) {
  return (state.peaceOffers || []).find(o => o.from === from && o.to === to) || null;
}

export function canOfferPeace(state, from, to) {
  if (state.winner) return { ok: false, reason: 'Spiel vorbei' };
  if (from === to || !players(state).includes(to)) return { ok: false, reason: 'Unbekannter Stamm' };
  if (!alive(state, to)) return { ok: false, reason: 'Stamm ist besiegt' };
  if (!hasTech(state, from, 'diplomacy')) return { ok: false, reason: 'Technologie fehlt: Diplomatie' };
  if (!hasMet(state, from, to)) return { ok: false, reason: 'Noch nicht begegnet' };
  if (atPeace(state, from, to)) return { ok: false, reason: 'Bereits Frieden' };
  const cool = state.warCooldown && state.warCooldown[pairKey(from, to)];
  if (cool && state.round < cool) return { ok: false, reason: `Erst ab Runde ${cool} wieder möglich` };
  if (pendingOffer(state, from, to)) return { ok: false, reason: 'Angebot läuft bereits' };
  return { ok: true };
}

// KI nimmt Frieden an, wenn der Anbieter nicht deutlich schwächer ist und sie
// nicht kurz vor dem Sieg über ihn steht.
export function aiAcceptsPeace(state, ai, from) {
  const mine = score(state, ai), theirs = score(state, from);
  const persona = own(PERSONAS, personaOf(state, ai));
  return mine <= theirs * (persona ? persona.peace : 1.25);
}

export function personaOf(state, player) {
  return (state.persona && state.persona[player]) || null;
}

function makePeace(state, a, b) {
  if (!state.peace) state.peace = {};
  state.peace[pairKey(a, b)] = state.round;
  state.peaceOffers = (state.peaceOffers || []).filter(o => !((o.from === a && o.to === b) || (o.from === b && o.to === a)));
}

export function offerPeace(state, from, to) {
  const chk = canOfferPeace(state, from, to);
  if (!chk.ok) return chk;
  if (isBot(state, to)) {
    if (aiAcceptsPeace(state, to, from)) { makePeace(state, from, to); return { ok: true, accepted: true }; }
    if (!state.warCooldown) state.warCooldown = {};
    state.warCooldown[pairKey(from, to)] = state.round + 3;
    return { ok: true, accepted: false };
  }
  if (!state.peaceOffers) state.peaceOffers = [];
  state.peaceOffers.push({ from, to, round: state.round });
  return { ok: true, pending: true };
}

export function respondPeace(state, to, from, accept) {
  if (!pendingOffer(state, from, to)) return { ok: false, reason: 'Kein Angebot' };
  if (accept) makePeace(state, from, to);
  else {
    state.peaceOffers = state.peaceOffers.filter(o => !(o.from === from && o.to === to));
    if (!state.warCooldown) state.warCooldown = {};
    state.warCooldown[pairKey(from, to)] = state.round + 3;
  }
  return { ok: true };
}

export function declareWar(state, a, b) {
  if (!atPeace(state, a, b)) return { ok: false, reason: 'Kein Frieden' };
  delete state.peace[pairKey(a, b)];
  logEvent(state, { kind: 'war', victim: b });
  if (!state.warCooldown) state.warCooldown = {};
  state.warCooldown[pairKey(a, b)] = state.round + 3;
  return { ok: true };
}

export function players(state) {
  return state.players && state.players.length ? state.players : ['player_1', 'player_2'];
}

export function tribeOf(state, player) {
  return (state.tribes && own(TRIBES, state.tribes[player])) || null;
}

export function tribeName(state, player) {
  const t = tribeOf(state, player);
  return t ? t.name : null;
}

export function playerColor(state, player) {
  const id = state.tribes && state.tribes[player];
  if (id) return tribeColor(id);
  return COLORS[player] ?? COLORS.neutral;
}

/** @param {GameState} state @param {PlayerId} player @returns {boolean} */
export function alive(state, player) {
  return state.cities.some(c => c.owner === player);
}

/** @param {GameState} state @param {number} q @param {number} r @returns {string} */
export function terrainAt(state, q, r) {
  return state.terrain[idx(q, r)];
}

/** @param {GameState} state @param {number} q @param {number} r @returns {Unit | undefined} */
export function unitAt(state, q, r) {
  return state.units.find(u => u.q === q && u.r === r) || null;
}

/** @param {GameState} state @param {number} q @param {number} r @returns {City | undefined} */
export function cityAt(state, q, r) {
  return state.cities.find(c => c.q === q && c.r === r) || null;
}

export function findUnit(state, id) {
  return state.units.find(u => u.id === id) || null;
}

export function citiesFor(state, player) {
  return state.cities.filter(c => c.owner === player);
}

export function coastal(state, city) {
  return neighbors(city.q, city.r).some(([nq, nr]) => {
    const t = terrainAt(state, nq, nr);
    return t === 'water' || t === 'ocean';
  });
}

export function resourceAt(state, q, r) {
  return (state.resources && state.resources[hk(q, r)]) || null;
}

export function improvementAt(state, q, r) {
  return (state.improvements && state.improvements[hk(q, r)]) || null;
}

export function hasReward(city, id) {
  return !!city.rewards && Object.values(city.rewards).includes(id);
}

export function territoryRadius(city) {
  return hasReward(city, 'borders') ? 2 : 1;
}

export function territory(city) {
  const rad = territoryRadius(city);
  if (rad === 1) return neighbors(city.q, city.r);
  const out = [];
  forEachHex((q, r) => {
    const d = hexDistance(city.q, city.r, q, r);
    if (d >= 1 && d <= rad) out.push([q, r]);
  });
  return out;
}

function inTerritory(city, q, r) {
  const d = hexDistance(city.q, city.r, q, r);
  // Gebiet reicht 1 oder 2 Felder weit: die Belohnung nur im seltenen Fall
  // d = 2 nachschlagen (tileCity läuft für jedes Feld über alle Städte).
  return d === 1 || (d === 2 && territoryRadius(city) === 2);
}

// Stadt, zu der ein Feld gehört. Überlappen sich Gebiete (Grenzerweiterung),
// gewinnt die nähere Stadt, bei Gleichstand die ältere – so zählt jedes Feld
// nur für eine Stadt. Stadtfelder selbst gehören zu keinem Gebiet.
export function tileCity(state, q, r) {
  if (cityAt(state, q, r)) return null;
  let best = null, bd = Infinity;
  for (const c of state.cities) {
    if (!inTerritory(c, q, r)) continue;
    const d = hexDistance(c.q, c.r, q, r);
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}

// Felder, die tatsächlich zu dieser Stadt gehören (Einkommen, Gebäude, Anzeige).
export function cityTiles(state, city) {
  return territory(city).filter(([q, r]) => tileCity(state, q, r) === city);
}

// Land je Stamm: Stadtfelder plus Stadtgebiet (jedes Feld zählt nur einmal).
export function landCounts(state) {
  /** @type {Record<string, number>} */
  const out = {};
  for (const c of state.cities) {
    if (!c.owner) continue;
    out[c.owner] = (out[c.owner] || 0) + 1 + cityTiles(state, c).length;
  }
  return out;
}

// Ertrag eines Gebäudes: fester Wert plus Nachbarschaftsbonus (Windmühle je
// Farm, Schmelzhütte je Mine, Markt je Gebäude) – nur eigene Nachbarfelder.
export function improvementIncome(state, owner, type, q, r) {
  const def = own(IMPROVEMENTS, type);
  if (!def) return 0;
  let s = def.pop;
  if (def.adjacent) {
    let n = 0;
    for (const [nq, nr] of neighbors(q, r)) {
      const imp = improvementAt(state, nq, nr);
      if (!imp || !ownLand(state, owner, nq, nr)) continue;
      const each = def.adjacent[imp] ?? (def.adjacent['*'] && imp !== type && own(IMPROVEMENTS, imp) && !IMPROVEMENTS[imp].monument ? def.adjacent['*'] : 0);
      n += each;
    }
    // Schmelzhütte: auch ein Berg ohne Mine daneben bringt etwas.
    if (def.adjacentTerrain) for (const [nq, nr] of neighbors(q, r)) {
      if (!improvementAt(state, nq, nr) && ownLand(state, owner, nq, nr)) n += def.adjacentTerrain[terrainAt(state, nq, nr)] || 0;
    }
    // Markt: genutzte Rohstoffe daneben zählen wie Gebäude.
    if (def.resources) for (const [nq, nr] of neighbors(q, r)) if (resourceAt(state, nq, nr) && ownLand(state, owner, nq, nr)) n += def.adjacent['*'];
    s += def.max ? Math.min(def.max, n) : n;
  }
  if (def.adjacentRes) for (const [nq, nr] of neighbors(q, r)) s += def.adjacentRes[resourceAt(state, nq, nr)] || 0;
  if (type === 'farm' && owner) s += techBonus(state, owner, 'farmBonus');
  return s;
}

// Einkommen einer Stadt: Bevölkerung + Ertrag ihrer Felder (Rohstoffe und
// Gebäude, siehe tileYield) + Belohnungen und Stammes-Fähigkeiten.
export function cityIncome(state, city) {
  let s = city.pop;
  for (const [q, r] of cityTiles(state, city)) s += tileYield(state, city, q, r);
  if (hasReward(city, 'workshop')) s += 1;
  if (hasReward(city, 'park')) s += 2;
  const perk = city.owner ? perkOf(state, city.owner) : null;
  if (perk === 'splendor' && city.isCapital) s += 2;
  if (perk === 'legion' && city.isCapital) s += 1;
  return s;
}

// Ertrag eines einzelnen Feldes für seine Stadt (Rohstoff oder Gebäude).
export function tileYield(state, city, q, r) {
  if (!city || cityAt(state, q, r)) return 0;
  const res = resourceAt(state, q, r);
  if (res) return 1 + (res === 'fish' && city.owner ? techBonus(state, city.owner, 'fishBonus') : 0);
  const imp = improvementAt(state, q, r);
  if (!imp || !own(IMPROVEMENTS, imp)) return 0;
  let s = improvementIncome(state, city.owner, imp, q, r);
  if (imp === 'farm' && city.owner && perkOf(state, city.owner) === 'harvest') s += 1;
  return s;
}

// Was brächte ein Gebäude auf (q, r)? Rechnet probeweise auf dem Spielstand und
// stellt ihn danach wieder her. Liefert das Einkommen vorher/nachher und die
// Nachbarfelder, deren Ertrag sich ändert (z. B. Windmühle neben neuer Farm).
export function improvePreview(state, city, type, q, r) {
  const owner = city.owner;
  const k = hk(q, r);
  if (!state.improvements) state.improvements = {};
  const spots = [[q, r], ...neighbors(q, r)];
  const yieldAt = () => spots.map(([nq, nr]) => tileYield(state, tileCity(state, nq, nr), nq, nr));
  const before = incomeFor(state, owner);
  const y0 = yieldAt();
  const had = Object.prototype.hasOwnProperty.call(state.improvements, k) ? state.improvements[k] : undefined;
  let after, y1;
  try {
    state.improvements[k] = type;
    after = incomeFor(state, owner) + (own(IMPROVEMENTS, type) && IMPROVEMENTS[type].monument ? MONUMENT_POP : 0);
    y1 = yieldAt();
  } finally {
    if (had === undefined) delete state.improvements[k]; else state.improvements[k] = had;
  }
  const changed = [];
  spots.forEach(([nq, nr], i) => { if (i > 0 && y1[i] !== y0[i]) changed.push({ q: nq, r: nr, delta: y1[i] - y0[i] }); });
  return { before, after, gain: after - before, here: y1[0], changed };
}

export function incomeFor(state, player) {
  let s = 0;
  let cities = 0;
  for (const c of state.cities) if (c.owner === player) { s += cityIncome(state, c); cities += 1; }
  const techs = state.techs[player] || [];
  if (techs.includes('construction')) s += cities;
  if (techs.includes('trade')) s += cities;
  if (techs.includes('scholarship')) s += citiesFor(state, player).filter(c => c.pop >= 3).length;
  if (techs.includes('harbors')) s += citiesFor(state, player).reduce((a, c) => a + cityPorts(state, c).length, 0);
  if (perkOf(state, player) === 'traders') s += Math.floor(cities / 2);
  if (isBot(state, player)) {
    const lvl = own(AI_LEVELS, state.aiLevel) || AI_LEVELS.normal;
    s = Math.floor(s * lvl.incomeFactor) + (cities ? lvl.incomeBonus : 0);
  }
  return s;
}

/** @param {GameState} state @param {PlayerId} player @returns {boolean} */
export function isBot(state, player) {
  return !!state.ai && state.ai.includes(player);
}

export function maxMove(state, owner, type) {
  let base = UNITS[type].move + techBonus(state, owner, 'move', type);
  if (hasAbility(type, 'water') && perkOf(state, owner) === 'seafarer') base += 1;
  return base;
}

export function ownLand(state, owner, q, r) {
  const c = cityAt(state, q, r) || tileCity(state, q, r);
  return !!c && c.owner === owner;
}

function hasTech(state, owner, tech) {
  return !!tech && !!state.techs[owner] && state.techs[owner].includes(tech);
}

export function isAir(type) {
  return hasAbility(type, 'air');
}

// q/r sind optional: Nur mit Koordinaten zählen Brücken, Häfen und Städte.
export function canEnter(state, unit, tile, q, r) {
  const t = TERRAIN[tile];
  if (!t) return false;
  // Luft-Einheiten fliegen überall hin, nur nicht in fremde Städte; dorthin
  // dürfen auch Händlerkarren nicht (Handel geht von außen).
  if (isAir(unit.type) || hasAbility(unit.type, 'trade')) {
    const c = q != null ? cityAt(state, q, r) : null;
    if (c && c.owner !== unit.owner) return false;
    if (isAir(unit.type)) return true;
  }
  if (hasAbility(unit.type, 'water')) {
    if (tile === 'water' || tile === 'ocean') return true;
    // Eingeschiffte Landeinheiten dürfen wieder an Land gehen.
    return !!unit.carry && canEnter(state, { ...unit, type: unit.carry, carry: null }, tile, q, r);
  }
  if (q != null && bridgeAt(state, q, r)) return true;
  // Einschiffen: Landeinheiten betreten Wasser über einen eigenen Hafen.
  if (q != null && isWet(tile) && ownPort(state, unit.owner, q, r)) return true;
  if (!t.walkable) return false;
  if (tile === 'mountain' && hasAbility(unit.type, 'scout')) return true;
  if (t.enterTech) return hasTech(state, unit.owner, t.enterTech);
  return true;
}

// Bewegungskosten eines Feldes. Schiffe fahren auf Wasser mit 1 pro Feld
// (sonst käme ein Boot mit Bewegung 2 nur ein Feld weit), Brücken kosten
// für Landeinheiten wie ebenes Land 1.
export function moveCost(state, unit, q, r) {
  const tile = terrainAt(state, q, r);
  if (isAir(unit.type)) return 1;
  if (hasAbility(unit.type, 'water') && isWet(tile)) return 1;
  if (bridgeAt(state, q, r)) return 1;
  // Wege: im eigenen Gebiet kostet jedes Landfeld nur 1 Bewegung.
  if (hasTech(state, unit.owner, 'roads') && ownLand(state, unit.owner, q, r)) return 1;
  // Waldläufer kennen die Pfade durch Wald, Hügel und Sumpf (Berge nicht).
  if (hasAbility(unit.type, 'ranger') && (tile === 'forest' || tile === 'hills' || tile === 'swamp')) return 1;
  const perk = perkOf(state, unit.owner);
  if (tile === 'forest' && perk === 'woodland') return 1;
  if (tile === 'mountain' && perk === 'mountaineer') return 1;
  return TERRAIN[tile].move;
}

export function ownPort(state, owner, q, r) {
  if (improvementAt(state, q, r) !== 'port') return false;
  const c = tileCity(state, q, r);
  return !!c && c.owner === owner;
}

// Wechselt die Einheit mit diesem Schritt zwischen Land und Wasser?
// (Für Schiffe ist ein Brückenfeld Wasser, für Landeinheiten Land.)
export function switchesDomain(state, unit, q, r) {
  if (isAir(unit.type)) return false;
  const wet = isWet(terrainAt(state, q, r));
  if (hasAbility(unit.type, 'water')) return !wet;
  return wet && !bridgeAt(state, q, r);
}

export function bridgeAt(state, q, r) {
  return !!(state.bridges && state.bridges[hk(q, r)] != null);
}

export function roadAt(state, q, r) {
  return !!(state.roads && state.roads[hk(q, r)]);
}

// Teil des Straßennetzes: Straße, Stadt oder Brücke.
export function onRoadNet(state, q, r) {
  return roadAt(state, q, r) || !!cityAt(state, q, r) || bridgeAt(state, q, r);
}

// Straße auf (q, r) möglich? `byUnit`: Bau durch eine Einheit vor Ort statt
// über das Stadtmenü (dann auch außerhalb des eigenen Gebiets erlaubt).
export function canBuildRoad(state, player, q, r, byUnit = false) {
  if (state.winner) return { ok: false, reason: 'Spiel vorbei' };
  if (!isCoord(q, r)) return { ok: false, reason: 'Ungültiges Feld' };
  if (!hasTech(state, player, ROAD.tech)) return { ok: false, reason: `Technologie fehlt: ${TECHS[ROAD.tech].name}` };
  if (!inBounds(q, r)) return { ok: false, reason: 'Außerhalb der Karte' };
  const t = TERRAIN[terrainAt(state, q, r)];
  if (!t.walkable) return { ok: false, reason: 'Nur auf Land' };
  if (roadAt(state, q, r)) return { ok: false, reason: 'Hier ist schon ein Weg' };
  if (cityAt(state, q, r)) return { ok: false, reason: 'Städte sind schon angebunden' };
  const owner = tileCity(state, q, r);
  if (owner && owner.owner && owner.owner !== player) return { ok: false, reason: 'Fremdes Gebiet' };
  if (!byUnit && !(owner && owner.owner === player)) return { ok: false, reason: 'Nicht im eigenen Gebiet' };
  if (state.stars[player] < ROAD.cost) return { ok: false, reason: 'Zu wenig Sterne' };
  return { ok: true };
}

export function buildRoad(state, player, q, r, unit = null) {
  if (unit) {
    if (unit.owner !== player || unit.q !== q || unit.r !== r) return { ok: false, reason: 'Einheit steht nicht hier' };
    if (unit.carry || hasAbility(unit.type, 'water') || isAir(unit.type)) return { ok: false, reason: 'Nur Landeinheiten' };
    if (unit.mp <= 0 && unit.hasMoved) return { ok: false, reason: 'Keine Bewegung mehr' };
  }
  const chk = canBuildRoad(state, player, q, r, !!unit);
  if (!chk.ok) return chk;
  if (!state.roads) state.roads = {};
  state.roads[hk(q, r)] = true;
  state.stars[player] -= ROAD.cost;
  if (unit) { unit.mp = 0; unit.hasMoved = true; }
  return { ok: true };
}

export function defenceBonus(state, defender) {
  if (isAir(defender.type)) return DEF_BONUS.none;
  const tile = terrainAt(state, defender.q, defender.r);
  const t = TERRAIN[tile];
  let b = t.def;
  if (t.tech && !hasTech(state, defender.owner, t.tech)) b = DEF_BONUS.none;
  // Burg wie Wachturm: schützt nur Einheiten im eigenen Gebiet, nicht den Gegner, der sie besetzt.
  if (improvementAt(state, defender.q, defender.r) === 'fort' && ownLand(state, defender.owner, defender.q, defender.r)) b = Math.max(b, DEF_BONUS.fort);
  // Wachturm im eigenen Gebiet: darauf und daneben anderthalbfache Verteidigung.
  if ([[defender.q, defender.r], ...neighbors(defender.q, defender.r)].some(([q, r]) =>
    improvementAt(state, q, r) === 'watchtower' && ownLand(state, defender.owner, q, r))) b = Math.max(b, DEF_BONUS.standard);
  const city = cityAt(state, defender.q, defender.r);
  if (city && city.owner === defender.owner && hasAbility(defender.type, 'fortify')) {
    b = Math.max(b, hasReward(city, 'wall') ? DEF_BONUS.wall : DEF_BONUS.standard);
  }
  return b;
}

// Echte Kampfformel (BattleHelpers / Community-Wiki).
// damage = Schaden am Verteidiger, retaliation = Schaden am Angreifer.
export function battleResults(state, attacker, defender) {
  const atk = attackOf(state, attacker);
  const dv = defenseOf(state, defender);
  const af = atk * (attacker.hp / hpCap(attacker));
  const df = dv * (defender.hp / hpCap(defender)) * defenceBonus(state, defender);
  const total = af + df;
  if (total <= 0) return { damage: 0, retaliation: 0 };
  let damage = Math.round((af / total) * atk * ACCELERATOR);
  let retaliation = Math.round((df / total) * dv * ACCELERATOR);
  // Pikeniere gegen Reiterei: anderthalbfacher Schaden in beide Richtungen.
  const mounted = u => ['rider', 'knight', 'paladin', 'horsearcher'].includes(u.type);
  if (hasAbility(attacker.type, 'pikes') && mounted(defender)) damage = Math.round(damage * 1.5);
  if (hasAbility(defender.type, 'pikes') && mounted(attacker)) retaliation = Math.round(retaliation * 1.5);
  // Rammbock: dreifacher Schaden gegen Städte und Burgen, dort kein Gegenschlag.
  if (hasAbility(attacker.type, 'siege') && (cityAt(state, defender.q, defender.r) || improvementAt(state, defender.q, defender.r) === 'fort')) {
    damage = Math.round(damage * 3);
    retaliation = 0;
  }
  const ranged = u => UNITS[u.type].range >= 2;
  // Fernkämpfer gegen Luft: Zerbrechliches fällt sofort, große Hüllen leiden doppelt.
  if (isAir(defender.type) && ranged(attacker)) {
    if (hasAbility(defender.type, 'fragile')) damage = defender.hp;
    else if (hasAbility(defender.type, 'flak')) damage *= 2;
  }
  // Der Brander geht beim Angriff unter, es gibt nichts zurückzuschlagen.
  if (hasAbility(attacker.type, 'fireship')) retaliation = 0;
  if (isAir(attacker.type)) {
    // Nahkämpfer können nicht nach oben zurückschlagen.
    if (!ranged(defender)) retaliation = 0;
    else if (retaliation > 0 && hasAbility(attacker.type, 'fragile')) retaliation = attacker.hp;
    else if (hasAbility(attacker.type, 'flak')) retaliation *= 2;
  }
  return { damage, retaliation };
}

// Sichtweite einer Einheit: Berge geben mindestens 2, Späher dort +1,
// Segeln +1 für alle.
export function unitSight(state, u) {
  let radius = UNITS[u.type].sight ?? VISION.unit;
  const tile = terrainAt(state, u.q, u.r);
  if (tile === 'mountain') {
    radius = Math.max(radius, 2);
    if (hasAbility(u.type, 'scout')) radius += 1;
  } else if (!isAir(u.type) && TERRAIN[tile] && TERRAIN[tile].sight) radius += TERRAIN[tile].sight;
  if (hasTech(state, u.owner, 'sailing')) radius += 1;
  if ((u.type === 'rider' || u.type === 'knight') && perkOf(state, u.owner) === 'lookouts') radius += 1;
  radius += techBonus(state, u.owner, 'sightAll');
  return radius;
}

export function visibleKeys(state, player) {
  const keys = new Set();
  if (state.noFog) { forEachHex((q, r) => keys.add(hk(q, r))); return keys; }
  const addArea = (q, r, rad) => {
    // Nur das Rechteck um (q, r) statt der ganzen Karte; gleiche Reihenfolge wie forEachHex.
    for (let nr = r - rad; nr <= r + rad; nr++) {
      for (let nq = q - rad; nq <= q + rad; nq++) {
        if (inBounds(nq, nr) && hexDistance(q, r, nq, nr) <= rad) keys.add(hk(nq, nr));
      }
    }
  };
  for (const u of state.units) {
    if (u.owner !== player) continue;
    addArea(u.q, u.r, unitSight(state, u));
  }
  for (const c of state.cities) {
    if (c.owner === player) addArea(c.q, c.r, VISION.city);
  }
  for (const [k, imp] of Object.entries(state.improvements || {})) {
    if (!own(IMPROVEMENTS, imp) || !IMPROVEMENTS[imp].sight) continue;
    const [q, r] = k.split(',').map(Number);
    if (ownLand(state, player, q, r)) addArea(q, r, IMPROVEMENTS[imp].sight);
  }
  return keys;
}

export function updateExplored(state, player) {
  if (!state.explored || !state.explored[player]) return false;
  const visible = visibleKeys(state, player);
  const known = new Set(state.explored[player]);
  let changed = false;
  for (const k of visible) {
    if (!known.has(k)) { known.add(k); state.explored[player].push(k); changed = true; }
  }
  rememberCities(state, player, visible);
  for (const u of state.units) if (u.owner !== player && visible.has(hk(u.q, u.r))) meet(state, player, u.owner);
  for (const c of state.cities) if (c.owner && c.owner !== player && visible.has(hk(c.q, c.r))) meet(state, player, c.owner);
  return changed;
}

// --- Gedächtnis im Nebel ------------------------------------------------------
// Jeder Spieler merkt sich Städte so, wie er sie zuletzt gesehen hat. Was
// danach außerhalb seiner Sicht passiert (Eroberung, Wachstum, Mauer), sieht
// er erst, wenn wieder eine Einheit oder Stadt hinschaut.

function citySnapshot(c) {
  return {
    owner: c.owner, pop: c.pop, wall: hasReward(c, 'wall'), isCapital: !!c.isCapital,
    park: hasReward(c, 'park'), workshop: hasReward(c, 'workshop')
  };
}

function rememberCities(state, player, keys) {
  if (!state.cityMemory) state.cityMemory = {};
  const mem = state.cityMemory[player] || (state.cityMemory[player] = {});
  for (const c of state.cities) {
    const k = hk(c.q, c.r);
    if (keys.has(k)) mem[k] = citySnapshot(c);
  }
}

// Wie `viewer` die Stadt gerade sieht: live (eigene oder sichtbare Stadt),
// als Erinnerung (entdeckt, aber außer Sicht) oder gar nicht (null).
export function cityView(state, viewer, city) {
  const live = { ...citySnapshot(city), q: city.q, r: city.r, live: true };
  if (!viewer || !state.explored || !state.explored[viewer]) return live;
  if (city.owner === viewer || isVisible(state, viewer, city.q, city.r)) return live;
  if (!isExplored(state, viewer, city.q, city.r)) return null;
  const mem = state.cityMemory && state.cityMemory[viewer] && state.cityMemory[viewer][hk(city.q, city.r)];
  // Alte Spielstände ohne Gedächtnis: neutral anzeigen statt live zu verraten.
  const snap = mem || { owner: null, pop: 1, wall: false, isCapital: false };
  return { ...snap, q: city.q, r: city.r, live: false };
}

// Set-Cache pro explored-Array: vermeidet Array.includes (O(n)) bei
// jedem Aufruf. Wird neu gebaut, sobald das Array wächst oder ersetzt wird.
const exploredCache = new WeakMap();
function exploredSetOf(arr) {
  let entry = exploredCache.get(arr);
  if (!entry || entry.len !== arr.length) {
    entry = { len: arr.length, set: new Set(arr) };
    exploredCache.set(arr, entry);
  }
  return entry.set;
}

export function isExplored(state, player, q, r) {
  if (!player || !state.explored || !state.explored[player]) return true;
  return exploredSetOf(state.explored[player]).has(hk(q, r));
}

// Aktuell sichtbar (nicht nur einmal entdeckt): innerhalb der Sichtweite
// einer eigenen Einheit oder Stadt.
export function isVisible(state, player, q, r) {
  if (!player || !state.explored || !state.explored[player] || state.noFog) return true;
  for (const u of state.units) {
    if (u.owner !== player) continue;
    if (hexDistance(u.q, u.r, q, r) <= unitSight(state, u)) return true;
  }
  for (const c of state.cities) {
    if (c.owner === player && hexDistance(c.q, c.r, q, r) <= VISION.city) return true;
  }
  // Wachtürme wie in visibleKeys: sonst wäre ein Feld nebelfrei, der Gegner
  // darauf aber unsichtbar und nicht angreifbar. Nur die nahen Felder prüfen.
  for (let nr = r - MAX_IMP_SIGHT; nr <= r + MAX_IMP_SIGHT; nr++) {
    for (let nq = q - MAX_IMP_SIGHT; nq <= q + MAX_IMP_SIGHT; nq++) {
      const imp = improvementAt(state, nq, nr);
      const sight = imp && own(IMPROVEMENTS, imp) && IMPROVEMENTS[imp].sight;
      if (sight && hexDistance(nq, nr, q, r) <= sight && ownLand(state, player, nq, nr)) return true;
    }
  }
  return false;
}
const MAX_IMP_SIGHT = Math.max(0, ...Object.values(IMPROVEMENTS).map(d => d.sight || 0));

// Spieler, der keine Städte mehr hat (z. B. Mensch im KI-Modus besiegt).
export function isEliminated(state, player) {
  return players(state).includes(player) && !alive(state, player);
}

// Steht eine feindliche Einheit so nah, dass sie diese Einheit angreifen könnte?
export function threatened(state, u) {
  return state.units.some(e =>
    hostile(state, e.owner, u.owner) && canEverAttack(e.type) &&
    hexDistance(e.q, e.r, u.q, u.r) <= rangeOf(state, e)
  );
}

// Eigene Städte, die eine sichtbare feindliche Kampfeinheit im nächsten Zug
// erreichen und angreifen könnte (Bewegung + Reichweite, ohne Gelände).
export function threatenedCities(state, player) {
  const foes = state.units.filter(e => hostile(state, player, e.owner) && canEverAttack(e.type) &&
    isVisible(state, player, e.q, e.r));
  if (!foes.length) return [];
  return citiesFor(state, player).filter(c => foes.some(e =>
    hexDistance(e.q, e.r, c.q, c.r) <= maxMove(state, e.owner, e.type) + rangeOf(state, e)));
}

// Heilt zu Rundenbeginn: Verschanzer, die nichts getan haben (wie bisher),
// und jede Einheit, die nicht angegriffen hat und außer Reichweite aller
// Gegner steht – auch wenn sie sich bewegt hat.
export function canRegenerate(state, u) {
  if (u.hp >= hpCap(u) || u.acted) return false;
  if (isAir(u.type) && !ownLand(state, u.owner, u.q, u.r)) return false;
  if (hasAbility(u.type, 'fortify') && !u.hasMoved) return true;
  return !threatened(state, u);
}

export function startTurn(state) {
  const p = state.turn;
  const spirit = techBonus(state, p, 'heal');

  for (const u of state.units) {
    if (u.owner !== p || !canRegenerate(state, u)) continue;
    const city = cityAt(state, u.q, u.r);
    const home = city || tileCity(state, u.q, u.r);
    const cloister = home && home.owner === p && cityTiles(state, home).some(([q, r]) => improvementAt(state, q, r) === 'monastery') ? 2 : 0;
    const amt = (city && city.owner === p ? 4 : 2) + spirit + cloister;
    u.hp = Math.min(hpCap(u), u.hp + amt);
  }
  for (const u of state.units) {
    if (u.owner !== p || !hasAbility(u.type, 'heal') || u.acted || u.hasMoved) continue;
    for (const [nq, nr] of neighbors(u.q, u.r)) {
      const ally = unitAt(state, nq, nr);
      if (ally && ally.owner === p && ally !== u) {
        ally.hp = Math.min(hpCap(ally), ally.hp + 4 + spirit);
      }
    }
  }
  for (const u of state.units) {
    if (u.owner === p) {
      u.mp = maxMove(state, p, u.type);
      u.acted = false;
      u.hasMoved = false;
    }
  }
  for (const c of state.cities) {
    if (c.owner === p) { c.trained = false; c.trainedShip = false; }
  }
  state.stars[p] += incomeFor(state, p);
  checkMonuments(state, p);
  if (!state.peak) state.peak = {};
  const owned = citiesFor(state, p).length;
  state.peak[p] = Math.max(state.peak[p] || 0, owned);
  // Für den Erfolg „Comeback“: von 3+ Städten auf eine geschrumpft.
  if (owned === 1 && state.peak[p] >= 3) {
    if (!state.comeback) state.comeback = {};
    state.comeback[p] = true;
  }
  updateExplored(state, p);
}

/** @param {GameState} state */
export function endTurn(state) {
  if (state.winner) return;
  const list = players(state);
  const n = list.length;
  const i = list.indexOf(state.turn);
  const startRound = state.round;
  let next = (i + 1) % n;
  if (next === 0) state.round += 1;
  state.turn = list[next];
  let guard = 0;
  while (!alive(state, state.turn) && guard < n * 2) {
    next = (next + 1) % n;
    if (next === 0) state.round += 1;
    state.turn = list[next];
    guard++;
  }
  if (state.round !== startRound) {
    if (state.turnLimit && state.round > state.turnLimit) {
      finishByScore(state);
      return;
    }
    recordHistory(state);
  }
  startTurn(state);
  // Schnappschuss nach dem Rundenbeginn (Wachstum, Heilung …), so wie man die Runde sieht.
  if (state.round !== startRound) recordFrame(state);
}

export function canAttackNow(state, unit) {
  if (unit.acted) return false;
  if (unit.hasMoved && !hasAbility(unit.type, 'dash')) return false;
  return true;
}

// Belegte Felder einmal einsammeln statt für jedes Nachbarfeld alle
// Einheiten zu durchsuchen (reachableMap/inZoc sind die KI-Hotspots).
function occupancy(state) {
  const occ = new Map();
  for (const u of state.units) occ.set(hk(u.q, u.r), u);
  return occ;
}

// Weg zu (q, r) als Liste von Feldern (ohne Startfeld) – für die Laufanimation.
export function pathTo(state, unit, q, r) {
  const prev = new Map();
  const reach = reachableMap(state, unit, prev);
  const goal = hk(q, r);
  if (!reach.has(goal)) return [];
  const path = [];
  let k = goal;
  const start = hk(unit.q, unit.r);
  for (let guard = 0; k && k !== start && guard < 64; guard++) {
    path.unshift(k.split(',').map(Number));
    k = prev.get(k);
  }
  return path;
}

export function reachableMap(state, unit, prev = null) {
  const out = new Map();
  if (!unit || !own(UNITS, unit.type) || !(unit.mp > 0)) return out;
  if (unit.acted && !(hasAbility(unit.type, 'escape') || hasAbility(unit.type, 'persist'))) return out;
  // Intern in halben Schritten rechnen (Straße zu Straße = 1 halber Schritt).
  const budget = Math.round(unit.mp * 2);
  const land = !hasAbility(unit.type, 'water') && !isAir(unit.type);
  const flying = isAir(unit.type);
  const occ = occupancy(state);
  const zocCache = new Map();
  const zoc = (q, r) => {
    const k = hk(q, r);
    if (!zocCache.has(k)) zocCache.set(k, inZoc(state, unit, q, r, occ));
    return zocCache.get(k);
  };
  const dist = new Map([[hk(unit.q, unit.r), 0]]);
  // Kosten sind kleine ganze Zahlen: Eimer je Kostenstufe statt Sortieren.
  const buckets = [[[unit.q, unit.r]]];
  for (let cost = 0; cost < buckets.length; cost++) {
    for (const [q, r] of buckets[cost] || []) {
      if (cost > (dist.get(hk(q, r)) ?? Infinity)) continue;
      for (const [nq, nr] of neighbors(q, r)) {
        const k = hk(nq, nr);
        if (occ.has(k)) continue;
        const tile = terrainAt(state, nq, nr);
        if (!canEnter(state, unit, tile, nq, nr)) continue;
        const c = cityAt(state, nq, nr);
        if (c && atPeace(state, unit.owner, c.owner)) continue;
        const switching = switchesDomain(state, unit, nq, nr);
        // Ein- und Ausschiffen verbraucht die restliche Bewegung, ebenso das
        // Betreten eines Sumpfs (außer über einen Weg oder als Waldläufer).
        const road = land && onRoadNet(state, q, r) && onRoadNet(state, nq, nr);
        const step = road ? 1 : moveCost(state, unit, nq, nr) * 2;
        const stuck = switching || (land && !road && TERRAIN[tile].stop && !hasAbility(unit.type, 'ranger') && !bridgeAt(state, nq, nr));
        const nc = stuck ? Math.max(cost + step, budget) : cost + step;
        if (nc > budget) continue;
        if (nc < (dist.get(k) ?? Infinity)) {
          dist.set(k, nc);
          if (prev) prev.set(k, hk(q, r));
          // Kontrollzone: Neben einem Feind endet der Zug; auch nach dem
          // Wechsel zwischen Land und Wasser geht es nicht weiter.
          if (!stuck && (flying || !zoc(nq, nr))) (buckets[nc] || (buckets[nc] = [])).push([nq, nr]);
        }
      }
    }
  }
  dist.delete(hk(unit.q, unit.r));
  for (const [k, v] of dist) out.set(k, v / 2);
  return out;
}

// Kontrollzone: Ein Feld neben einer feindlichen Einheit beendet die Bewegung.
export function inZoc(state, unit, q, r, occ = null) {
  return neighbors(q, r).some(([nq, nr]) => {
    const e = occ ? occ.get(hk(nq, nr)) : unitAt(state, nq, nr);
    return e && e !== unit && hostile(state, unit.owner, e.owner);
  });
}

// Einheiten ohne Angriffswert (Siedler) greifen nie an – außer sie können
// bekehren (Gedankenbeuger).
/**
 * Was eine Einheit in ihrem nächsten Zug erreichen könnte: Felder, die sie mit
 * voller Bewegung betreten kann (`move`), und Felder, die sie von dort oder
 * vom Stand aus angreifen kann (`hit`, Schlüssel "q,r"). Für die Anzeige der
 * Reichweite gegnerischer Einheiten und die Gefahrenkarte.
 */
export function threatReach(state, unit) {
  if (!unit || !own(UNITS, unit.type)) return { move: new Map(), hit: [] };
  const ghost = { ...unit, mp: maxMove(state, unit.owner, unit.type), acted: false, hasMoved: false };
  const move = hasAbility(unit.type, 'static') ? new Map() : reachableMap(state, ghost);
  const hit = new Set();
  if (canEverAttack(unit.type)) {
    const range = Math.max(1, rangeOf(state, unit));
    const from = [hk(unit.q, unit.r), ...move.keys()];
    for (const k of from) {
      const [q0, r0] = k.split(',').map(Number);
      let ring = [[q0, r0]];
      const seen = new Set([k]);
      for (let d = 0; d < range; d++) {
        const next = [];
        for (const [q, r] of ring) {
          for (const [nq, nr] of neighbors(q, r)) {
            const nk = hk(nq, nr);
            if (seen.has(nk)) continue;
            seen.add(nk);
            next.push([nq, nr]);
            hit.add(nk);
          }
        }
        ring = next;
      }
    }
  }
  hit.delete(hk(unit.q, unit.r));
  return { move, hit: [...hit] };
}

export function canEverAttack(type) {
  return UNITS[type].atk > 0 || hasAbility(type, 'convert');
}

export function attackTargets(state, unit) {
  if (!unit || !own(UNITS, unit.type) || !canEverAttack(unit.type)) return [];
  if (!canAttackNow(state, unit)) return [];
  const range = rangeOf(state, unit);
  return state.units.filter(u =>
    hostile(state, unit.owner, u.owner) &&
    // Luft-Einheiten erreichen nur Fernkämpfer (Reichweite ab 2).
    !(isAir(u.type) && range < 2) &&
    hexDistance(unit.q, unit.r, u.q, u.r) <= range &&
    isVisible(state, unit.owner, u.q, u.r) &&
    // Bekehren in einer fremden Stadt nur, wenn die Einheit danach hinaus kann.
    !(hasAbility(unit.type, 'convert') && convertBlocked(state, u, unit.owner))
  );
}

// Eine bekehrte Einheit darf nicht in einer Stadt ihres alten Besitzers
// stehen bleiben (sie würde die Stadt sperren, ohne sie zu erobern): Sie
// zieht auf ein freies Nachbarfeld. Kein Platz = Bekehren nicht möglich.
function convertSpot(state, unit, owner) {
  const c = cityAt(state, unit.q, unit.r);
  if (!c || c.owner === owner) return [unit.q, unit.r];
  for (const [nq, nr] of neighbors(unit.q, unit.r)) {
    if (unitAt(state, nq, nr) || cityAt(state, nq, nr)) continue;
    if (canEnter(state, { ...unit, owner }, terrainAt(state, nq, nr), nq, nr)) return [nq, nr];
  }
  return null;
}

function convertBlocked(state, unit, owner) {
  return !convertSpot(state, unit, owner);
}

function finishAction(attacker) {
  attacker.acted = true;
  if (!(hasAbility(attacker.type, 'escape') || hasAbility(attacker.type, 'persist'))) {
    attacker.mp = 0;
    attacker.hasMoved = true;
  }
}

// --- Schonfrist -------------------------------------------------------------
// In den ersten Runden greift die KI Menschen nicht an – bis ein Mensch diese
// KI selbst angreift oder ihr eine Stadt nimmt.

export function graceUntil(state) {
  return (own(AI_LEVELS, state.aiLevel) || AI_LEVELS.normal).grace || 0;
}

export function graceProtects(state, ai, target) {
  if (!target || !isBot(state, ai) || isBot(state, target)) return false;
  if (state.provoked && state.provoked[ai]) return false;
  return state.round <= graceUntil(state);
}

// Ein Mensch greift eine KI an: deren Schonfrist endet (Ereignis nur beim ersten Mal).
function provoke(state, human, ai) {
  if (!ai || !isBot(state, ai) || isBot(state, human)) return null;
  if (state.round > graceUntil(state) || (state.provoked && state.provoked[ai])) return null;
  if (!state.provoked) state.provoked = {};
  state.provoked[ai] = true;
  return { kind: 'provoke', player: ai };
}

// Zähler je Spieler für die Profil-Statistik (Eroberungen, Ausbildungen).
function countStat(state, key, player) {
  if (!player) return;
  if (!state[key]) state[key] = {};
  state[key][player] = (state[key][player] || 0) + 1;
}

// --- Ereignisprotokoll (für den Rückblick zu Beginn des eigenen Zuges) -------

export function logEvent(state, entry) {
  if (!state.log) state.log = [];
  state.logSeq = (state.logSeq || 0) + 1;
  state.log.push({ seq: state.logSeq, round: state.round, by: state.turn, ...entry });
  if (state.log.length > 80) state.log.shift();
}

// Alles, was andere seit dem letzten Abruf von `player` getan haben (gegen ihn
// und untereinander); markiert als gelesen.
export function takeReport(state, player) {
  if (!state.logSeen) state.logSeen = {};
  const seen = state.logSeen[player] || 0;
  state.logSeen[player] = state.logSeq || 0;
  return (state.log || []).filter(e => e.seq > seen && e.by !== player);
}

// Nur was `player` selbst betroffen hat.
export function takeNews(state, player) {
  return takeReport(state, player).filter(e => e.victim === player);
}

/** @param {GameState} state @param {Unit} attacker @param {Unit} defender */
export function attack(state, attacker, defender) {
  const events = [];
  // Regelprüfung auch hier, damit KI, Online-Gegner oder Konsole keine
  // ungültigen Angriffe ausführen können.
  if (!attacker || !defender || !attackTargets(state, attacker).includes(defender)) return { events, killed: false, ok: false };
  const dist = hexDistance(attacker.q, attacker.r, defender.q, defender.r);

  if (hasAbility(attacker.type, 'convert')) {
    if (dist === 1) {
      const prevOwner = defender.owner;
      const [sq, sr] = convertSpot(state, defender, attacker.owner);
      defender.q = sq;
      defender.r = sr;
      defender.owner = attacker.owner;
      defender.acted = true;
      defender.mp = 0;
      defender.hasMoved = true;
      events.push({ kind: 'convert', unit: defender.id, to: attacker.owner });
      logEvent(state, { kind: 'converted', victim: prevOwner, unit: defender.type, q: defender.q, r: defender.r });
      finishAction(attacker);
      updateExplored(state, attacker.owner);
    }
    return { events, killed: false };
  }

  meet(state, attacker.owner, defender.owner);
  const prov = provoke(state, attacker.owner, defender.owner);
  if (prov) events.push(prov);
  const res = battleResults(state, attacker, defender);
  defender.hp -= res.damage;
  events.push({ kind: 'damage', from: attacker.id, to: defender.id, dmg: res.damage });

  let killed = false;
  if (defender.hp <= 0) {
    defeat(state, defender, attacker, events);
    killed = true;
    if (UNITS[attacker.type].range === 1 && !isAir(attacker.type) && !hasAbility(attacker.type, 'fireship') && !switchesDomain(state, attacker, defender.q, defender.r)) {
      const tile = terrainAt(state, defender.q, defender.r);
      if (canEnter(state, attacker, tile, defender.q, defender.r) && !unitAt(state, defender.q, defender.r)) {
        attacker.q = defender.q;
        attacker.r = defender.r;
        const city = cityAt(state, attacker.q, attacker.r);
        if (city && city.owner !== attacker.owner) {
          const prev = city.owner;
          city.owner = attacker.owner;
          events.push({ kind: 'capture', city, from: prev, to: attacker.owner });
          countStat(state, 'capturesBy', attacker.owner);
          if (prev) countStat(state, 'lostBy', prev);
          if (hasAbility(attacker.type, 'siege')) countStat(state, 'siegeCapturesBy', attacker.owner);
          logEvent(state, { kind: 'cityLost', victim: prev, q: city.q, r: city.r });
          checkWinner(state);
        }
        const ruin = claimRuin(state, attacker);
        if (ruin) events.push(ruin);
      }
    }
  } else {
    logEvent(state, { kind: 'hit', victim: defender.owner, unit: defender.type, dmg: res.damage, q: defender.q, r: defender.r });
  }
  if (hasAbility(attacker.type, 'fireship')) {
    // Brandsatz: alle Feinde neben dem Ziel bekommen halben Schaden, der
    // Brander selbst sinkt.
    const splash = Math.max(1, Math.round(res.damage / 2));
    for (const [nq, nr] of neighbors(defender.q, defender.r)) {
      const v = unitAt(state, nq, nr);
      if (!v || v === attacker || v === defender || !hostile(state, attacker.owner, v.owner)) continue;
      // Wie ein direkter Treffer: Begegnung und Ende der KI-Schonfrist.
      meet(state, attacker.owner, v.owner);
      const vprov = provoke(state, attacker.owner, v.owner);
      if (vprov) events.push(vprov);
      v.hp -= splash;
      events.push({ kind: 'splash', from: attacker.id, to: v.id, dmg: splash });
      if (v.hp <= 0) defeat(state, v, attacker, events);
      else logEvent(state, { kind: 'hit', victim: v.owner, unit: v.type, dmg: splash, q: v.q, r: v.r });
    }
    state.units = state.units.filter(u => u !== attacker);
    events.push({ kind: 'kill', unit: attacker, sunk: true });
    attacker.acted = true;
    attacker.mp = 0;
    updateExplored(state, attacker.owner);
    return { events, killed };
  }
  if (!killed && !hasAbility(defender.type, 'stiff') && rangeOf(state, defender) >= dist && res.retaliation > 0) {
    attacker.hp -= res.retaliation;
    events.push({ kind: 'retaliate', from: defender.id, to: attacker.id, dmg: res.retaliation });
    if (attacker.hp <= 0) defeat(state, attacker, defender, events);
  }

  finishAction(attacker);
  updateExplored(state, attacker.owner);
  return { events, killed };
}

// Einheit besiegt (Angriff, Flächentreffer oder Gegenschlag): entfernen,
// melden, Beute und Zähler für den Sieger, Beförderung.
function defeat(state, victim, winner, events) {
  state.units = state.units.filter(u => u !== victim);
  events.push({ kind: 'kill', unit: victim });
  logEvent(state, { kind: 'unitLost', victim: victim.owner, unit: victim.type, q: victim.q, r: victim.r });
  if (!state.killsBy) state.killsBy = {};
  state.killsBy[winner.owner] = (state.killsBy[winner.owner] || 0) + 1;
  state.stars[winner.owner] += BOUNTY;
  events.push({ kind: 'bounty', player: winner.owner, stars: BOUNTY });
  const promo = addKill(winner);
  if (promo) events.push(promo);
}

// Sieg zählen; beim dritten Sieg wird die Einheit zum Veteranen befördert.
function addKill(u) {
  u.kills = (u.kills || 0) + 1;
  if (u.vet || u.kills < VETERAN_KILLS || UNITS[u.carry || u.type].reward) return null;
  u.vet = true;
  u.hp = hpCap(u);
  return { kind: 'promote', unit: u.id, type: u.carry || u.type };
}

const isCoord = (q, r) => Number.isInteger(q) && Number.isInteger(r);

/** @param {GameState} state @param {Unit} unit @param {number} q @param {number} r */
export function moveUnit(state, unit, q, r) {
  if (!isCoord(q, r)) return { ok: false };
  const reach = reachableMap(state, unit);
  const k = hk(q, r);
  if (!reach.has(k)) return { ok: false };
  const switching = switchesDomain(state, unit, q, r);
  unit.mp -= reach.get(k);
  unit.q = q;
  unit.r = r;
  unit.hasMoved = true;
  const events = [];
  if (switching) {
    if (unit.carry) {
      unit.type = unit.carry;
      delete unit.carry;
      events.push({ kind: 'disembark', unit: unit.id });
    } else {
      unit.carry = unit.type;
      unit.type = 'boat';
      events.push({ kind: 'embark', unit: unit.id });
    }
    unit.mp = 0;
  }
  const city = cityAt(state, q, r);
  if (city && city.owner !== unit.owner && !isAir(unit.type)) {
    const prev = city.owner;
    city.owner = unit.owner;
    events.push({ kind: 'capture', city, from: prev, to: unit.owner });
    countStat(state, 'capturesBy', unit.owner);
    if (prev) countStat(state, 'lostBy', prev);
    if (hasAbility(unit.type, 'siege')) countStat(state, 'siegeCapturesBy', unit.owner);
    const prov = provoke(state, unit.owner, prev);
    if (prov) events.push(prov);
    logEvent(state, { kind: 'cityLost', victim: prev, q: city.q, r: city.r });
    checkWinner(state);
  }
  const ruin = claimRuin(state, unit);
  if (ruin) events.push(ruin);
  const light = claimLighthouse(state, unit);
  if (light) events.push(light);
  updateExplored(state, unit.owner);
  return { ok: true, events };
}

/** @param {GameState} state */
export function checkWinner(state) {
  const list = players(state);
  const aliveList = list.filter(p => alive(state, p));
  if (aliveList.length === 1 && !state.winner) {
    state.winner = aliveList[0];
    state.endReason = 'conquest';
    recordHistory(state, true);
  }
  const dead = new Set(list.filter(p => !alive(state, p)));
  if (dead.size) state.units = state.units.filter(u => !dead.has(u.owner));
  // Wann und von wem ein Stamm besiegt wurde (für Leiste und Meldung).
  if (!state.eliminated) state.eliminated = {};
  for (const p of dead) {
    if (!state.eliminated[p]) {
      state.eliminated[p] = { round: state.round, by: state.turn !== p ? state.turn : null };
      logEvent(state, { kind: 'eliminated', victim: p });
    }
  }
}

export function unlockedUnits(state, player) {
  return UNIT_ORDER.filter(t => !UNITS[t].reward && (!UNITS[t].tech || state.techs[player].includes(UNITS[t].tech)));
}

// Häfen im eigenen Stadtgebiet; Schiffe entstehen auf einem freien davon.
export function cityPorts(state, city) {
  return cityTiles(state, city).filter(([q, r]) => improvementAt(state, q, r) === 'port');
}

export function cityAirfields(state, city) {
  return cityTiles(state, city).filter(([q, r]) => improvementAt(state, q, r) === 'airfield');
}

export function spawnSpot(state, city, type) {
  if (isAir(type)) return cityAirfields(state, city).find(([q, r]) => !unitAt(state, q, r)) || null;
  if (!hasAbility(type, 'water')) return unitAt(state, city.q, city.r) ? null : [city.q, city.r];
  return cityPorts(state, city).find(([q, r]) => !unitAt(state, q, r)) || null;
}

export function canTrain(state, city, type, player) {
  if (state.winner) return { ok: false, reason: 'Spiel vorbei' };
  if (city.owner !== player) return { ok: false, reason: 'Fremde Stadt' };
  const u = own(UNITS, type);
  if (!u) return { ok: false, reason: 'Unbekannte Einheit' };
  // Zwei Bauplätze: eine Landeinheit und – mit Hafen – zusätzlich ein Schiff pro Runde.
  if (hasAbility(type, 'water') ? city.trainedShip : city.trained) {
    return { ok: false, reason: hasAbility(type, 'water') ? 'Schon ein Schiff gebaut' : 'Bereits ausgebildet' };
  }
  if (u.reward) return { ok: false, reason: 'Nur als Stadtbelohnung' };
  if (u.retired) return { ok: false, reason: 'Nicht mehr im Spiel' };
  if (u.capital && !city.isCapital) return { ok: false, reason: 'Nur in der Hauptstadt' };
  if (u.tech && !state.techs[player].includes(u.tech)) return { ok: false, reason: 'Technologie fehlt' };
  // Schiffe laufen im Hafen vom Stapel, Landeinheiten in der Stadt.
  if (hasAbility(type, 'water')) {
    if (!cityPorts(state, city).length) return { ok: false, reason: 'Hafen nötig' };
    if (!spawnSpot(state, city, type)) return { ok: false, reason: 'Hafen besetzt' };
  } else if (isAir(type)) {
    if (!cityAirfields(state, city).length) return { ok: false, reason: 'Ballonplatz nötig' };
    if (!spawnSpot(state, city, type)) return { ok: false, reason: 'Ballonplatz besetzt' };
  } else if (unitAt(state, city.q, city.r)) return { ok: false, reason: 'Stadt besetzt' };
  if (state.stars[player] < unitCost(state, player, type)) return { ok: false, reason: 'Zu wenig Sterne' };
  return { ok: true };
}

let unitSeq = 0;
export function trainUnit(state, city, type, player) {
  const chk = canTrain(state, city, type, player);
  if (!chk.ok) return chk;
  const [sq, sr] = spawnSpot(state, city, type);
  state.stars[player] -= unitCost(state, player, type);
  if (hasAbility(type, 'water')) city.trainedShip = true;
  else city.trained = true;
  countStat(state, 'trainedBy', player);
  state.units.push({
    id: `${player.replace('_', '')}_${Date.now().toString(36)}_${unitSeq++}`,
    owner: player, type, q: sq, r: sr,
    hp: maxHp(type), mp: maxMove(state, player, type), hasMoved: false, acted: false,
    ...(hasAbility(type, 'trade') ? { home: { q: city.q, r: city.r } } : {})
  });
  updateExplored(state, player);
  return { ok: true };
}

// --- Handel (Händlerkarren) -----------------------------------------------------
// In oder neben einer anderen eigenen Stadt als der Heimatstadt oder einer
// fremden Stadt im Frieden: einmalig Sterne, mehr je weiter entfernt; bei
// fremden Städten anderthalbfach, und der Besitzer erhält 2 Sterne.
export function tradeOption(state, unit) {
  if (!unit || !hasAbility(unit.type, 'trade') || unit.acted) return null;
  const home = unit.home || null;
  let best = null;
  for (const [q, r] of [[unit.q, unit.r], ...neighbors(unit.q, unit.r)]) {
    const c = cityAt(state, q, r);
    if (!c || !c.owner || (home && c.q === home.q && c.r === home.r)) continue;
    // Fremde Städte nur im Frieden (Handel belohnt Diplomatie).
    if (c.owner !== unit.owner && !atPeace(state, unit.owner, c.owner)) continue;
    const dist = home ? hexDistance(home.q, home.r, c.q, c.r) : 3;
    const foreign = c.owner !== unit.owner;
    const stars = Math.min(16, Math.round((2 + dist) * (foreign ? 1.5 : 1)));
    if (!best || stars > best.stars) best = { city: c, stars, foreign };
  }
  return best;
}

export function trade(state, unit, player) {
  if (!unit || unit.owner !== player) return { ok: false, reason: 'Fremde Einheit' };
  const o = tradeOption(state, unit);
  if (!o) return { ok: false, reason: 'Keine Stadt zum Handeln in der Nähe' };
  state.stars[player] += o.stars;
  if (o.foreign) state.stars[o.city.owner] = (state.stars[o.city.owner] || 0) + 2;
  state.units = state.units.filter(u => u !== unit);
  countStat(state, 'tradesBy', player);
  if (!state.tradeStarsBy) state.tradeStarsBy = {};
  state.tradeStarsBy[player] = (state.tradeStarsBy[player] || 0) + o.stars;
  return { ok: true, stars: o.stars, foreign: o.foreign, city: o.city };
}

export function popCost(city) {
  return city.pop + 2;
}

export function canBuyPop(state, city, player) {
  if (state.winner) return { ok: false, reason: 'Spiel vorbei' };
  if (city.owner !== player) return { ok: false, reason: 'Fremde Stadt' };
  if (city.pop >= MAX_POP) return { ok: false, reason: 'Maximale Bevölkerung' };
  // Nur eine feindliche Einheit (Belagerung) blockiert das Wachstum –
  // die eigene Garnison darf in der Stadt stehen bleiben.
  const occupant = unitAt(state, city.q, city.r);
  if (occupant && occupant.owner !== player) return { ok: false, reason: 'Stadt belagert' };
  if (state.stars[player] < popCost(city)) return { ok: false, reason: 'Zu wenig Sterne' };
  return { ok: true };
}

export function buyPop(state, city, player) {
  const chk = canBuyPop(state, city, player);
  if (!chk.ok) return chk;
  state.stars[player] -= popCost(city);
  growCity(state, city, 1);
  return { ok: true };
}

// --- Gebäude (Improvements) ------------------------------------------------

export function canImprove(state, city, type, q, r) {
  const def = own(IMPROVEMENTS, type);
  if (!city || !isCoord(q, r)) return { ok: false, reason: 'Ungültiges Feld' };
  if (state.winner) return { ok: false, reason: 'Spiel vorbei' };
  if (!def) return { ok: false, reason: 'Unbekanntes Gebäude' };
  if (!inTerritory(city, q, r)) return { ok: false, reason: 'Nicht im Stadtgebiet' };
  if (cityAt(state, q, r)) return { ok: false, reason: 'Stadtfeld' };
  if (tileCity(state, q, r) !== city) return { ok: false, reason: 'Gehört zu einer anderen Stadt' };
  if (!def.terrain.includes(terrainAt(state, q, r))) return { ok: false, reason: 'Falsches Gelände' };
  if (improvementAt(state, q, r)) return { ok: false, reason: 'Bereits bebaut' };
  if (resourceAt(state, q, r)) return { ok: false, reason: 'Ressource wird genutzt' };
  if (bridgeAt(state, q, r)) return { ok: false, reason: 'Brücke im Weg' };
  if (campAt(state, q, r)) return { ok: false, reason: 'Söldnerlager' };
  if (unitAt(state, q, r)) return { ok: false, reason: 'Einheit im Weg' };
  if (def.monument && city.owner && !monumentReady(state, city.owner, type)) {
    return { ok: false, reason: `Erfolg fehlt: ${MONUMENTS[type].goal}` };
  }
  return { ok: true };
}

export function improve(state, city, type, q, r, player) {
  const chk = canImprove(state, city, type, q, r);
  if (!chk.ok) return chk;
  if (city.owner !== player) return { ok: false, reason: 'Fremde Stadt' };
  const def = IMPROVEMENTS[type];
  if (def.monument) {
    if (!state.improvements) state.improvements = {};
    state.improvements[hk(q, r)] = type;
    if (!state.monumentsBuilt) state.monumentsBuilt = {};
    (state.monumentsBuilt[player] || (state.monumentsBuilt[player] = [])).push(type);
    growCity(state, city, MONUMENT_POP);
    return { ok: true };
  }
  if (def.tech && !state.techs[player].includes(def.tech)) return { ok: false, reason: 'Technologie fehlt' };
  const cost = improvementCost(state, player, type);
  if (state.stars[player] < cost) return { ok: false, reason: 'Zu wenig Sterne' };
  state.stars[player] -= cost;
  if (!state.improvements) state.improvements = {};
  state.improvements[hk(q, r)] = type;
  return { ok: true };
}

export function attackPreview(state, attacker) {
  return attackTargets(state, attacker).map(target => {
    const { damage, retaliation } = battleResults(state, attacker, target);
    return { target, damage, retaliation };
  });
}

// --- Brücken ----------------------------------------------------------------

// Gespeichert wird je Brückenfeld die Achse (0–2): Die Brücke verbindet die
// Nachbarn in Richtung DIRS[a] und DIRS[a + 3].
function bridgeable(state, q, r) {
  return terrainAt(state, q, r) === 'water' && !bridgeAt(state, q, r) &&
    !unitAt(state, q, r) && !cityAt(state, q, r) && !improvementAt(state, q, r);
}

// Mögliche Brücken für eine Landeinheit: in jeder Richtung 1 oder 2 Felder
// Flachwasser, dahinter wieder Land.
export function bridgeOptions(state, unit) {
  if (!unit || hasAbility(unit.type, 'water') || isAir(unit.type) || UNITS[unit.type].reward) return [];
  const out = [];
  DIRS.forEach(([dq, dr], dir) => {
    const tiles = [];
    for (let i = 1; i <= BRIDGE.maxLen; i++) {
      const q = unit.q + dq * i, r = unit.r + dr * i;
      if (!inBounds(q, r) || !bridgeable(state, q, r)) break;
      tiles.push([q, r]);
      const eq = q + dq, er = r + dr;
      // Brücken stehen nur auf Wasser, also zählt hier nur echtes Land.
      if (inBounds(eq, er) && TERRAIN[terrainAt(state, eq, er)].walkable) {
        out.push({ dir, tiles: tiles.slice(), cost: tiles.length * BRIDGE.costPerTile });
        break;
      }
    }
  });
  return out;
}

export function canBuildBridge(state, unit, dir, player) {
  if (state.winner) return { ok: false, reason: 'Spiel vorbei' };
  if (!unit || unit.owner !== player) return { ok: false, reason: 'Nicht deine Einheit' };
  if (unit.acted) return { ok: false, reason: 'Einheit hat schon gehandelt' };
  if (!hasTech(state, player, BRIDGE.tech)) return { ok: false, reason: `Technologie fehlt: ${TECHS[BRIDGE.tech].name}` };
  const opt = bridgeOptions(state, unit).find(o => o.dir === dir);
  if (!opt) return { ok: false, reason: 'Hier ist keine Brücke möglich' };
  if (state.stars[player] < opt.cost) return { ok: false, reason: 'Zu wenig Sterne' };
  return { ok: true, option: opt };
}

export function buildBridge(state, unit, dir, player) {
  const chk = canBuildBridge(state, unit, dir, player);
  if (!chk.ok) return chk;
  if (!state.bridges) state.bridges = {};
  state.stars[player] -= chk.option.cost;
  for (const [q, r] of chk.option.tiles) state.bridges[hk(q, r)] = dir % 3;
  unit.acted = true;
  unit.mp = 0;
  unit.hasMoved = true;
  return { ok: true, tiles: chk.option.tiles };
}

// Brücken, die ein Schiff einreißen kann: auf dem eigenen oder einem
// Nachbarfeld, solange niemand anderes darauf steht.
export function destroyableBridges(state, unit) {
  if (!unit || !hasAbility(unit.type, 'water') || unit.acted) return [];
  return [[unit.q, unit.r], ...neighbors(unit.q, unit.r)].filter(([q, r]) => {
    if (!bridgeAt(state, q, r)) return false;
    const other = unitAt(state, q, r);
    return !other || other === unit;
  });
}

export function destroyBridge(state, unit, q, r, player) {
  if (state.winner) return { ok: false, reason: 'Spiel vorbei' };
  if (!unit || unit.owner !== player) return { ok: false, reason: 'Nicht deine Einheit' };
  if (!destroyableBridges(state, unit).some(([bq, br]) => bq === q && br === r)) {
    return { ok: false, reason: 'Keine Brücke in Reichweite' };
  }
  delete state.bridges[hk(q, r)];
  unit.acted = true;
  unit.mp = 0;
  unit.hasMoved = true;
  return { ok: true };
}

// --- Auflösen ---------------------------------------------------------------

// Einheiten aus Stadtbelohnungen (Riese) waren geschenkt: kein Erlös.
export function disbandRefund(unit) {
  const def = own(UNITS, unit.carry || unit.type);
  if (!def || def.reward) return 0;
  return Math.floor(def.cost * DISBAND_REFUND);
}

export function disbandUnit(state, unit, player) {
  if (state.winner) return { ok: false, reason: 'Spiel vorbei' };
  if (!unit || unit.owner !== player) return { ok: false, reason: 'Nicht deine Einheit' };
  if (state.turn !== player) return { ok: false, reason: 'Nicht dein Zug' };
  const refund = disbandRefund(unit);
  state.units = state.units.filter(u => u !== unit);
  state.stars[player] += refund;
  return { ok: true, refund };
}

// --- Lastenballon ----------------------------------------------------------------
// Nimmt eine benachbarte eigene Landeinheit auf (sie verschwindet von der Karte)
// und setzt sie später auf ein freies Nachbarfeld ab. Fällt der Ballon, ist
// auch die Fracht verloren.

const isLandType = t => !hasAbility(t, 'water') && !isAir(t);

export function loadOptions(state, balloon) {
  if (!balloon || !own(UNITS, balloon.type) || !hasAbility(balloon.type, 'cargo') || balloon.cargo || balloon.acted) return [];
  return state.units.filter(u => u.owner === balloon.owner && u !== balloon && isLandType(u.type) &&
    !u.acted && hexDistance(u.q, u.r, balloon.q, balloon.r) === 1);
}

export function loadCargo(state, balloon, unit) {
  if (!loadOptions(state, balloon).includes(unit)) return { ok: false, reason: 'Kann diese Einheit nicht aufnehmen' };
  state.units = state.units.filter(u => u !== unit);
  balloon.cargo = { ...unit };
  return { ok: true };
}

export function unloadOptions(state, balloon) {
  if (!balloon || !balloon.cargo || balloon.acted) return [];
  const cargo = { ...balloon.cargo, owner: balloon.owner };
  return neighbors(balloon.q, balloon.r).filter(([q, r]) => {
    if (unitAt(state, q, r)) return false;
    const c = cityAt(state, q, r);
    if (c && c.owner !== balloon.owner) return false;
    return canEnter(state, cargo, terrainAt(state, q, r), q, r) && !isWet(terrainAt(state, q, r));
  });
}

export function unloadCargo(state, balloon, q, r) {
  if (!unloadOptions(state, balloon).some(([a, b]) => a === q && b === r)) return { ok: false, reason: 'Hier kann nicht abgesetzt werden' };
  const u = { ...balloon.cargo, q, r, mp: 0, acted: true, hasMoved: true };
  delete balloon.cargo;
  state.units.push(u);
  balloon.acted = true;
  balloon.mp = 0;
  const events = [];
  const ruin = claimRuin(state, u);
  if (ruin) events.push(ruin);
  updateExplored(state, u.owner);
  return { ok: true, unit: u, events };
}

// --- Aufrüsten -------------------------------------------------------------------
// Im eigenen Gebiet, vor dem Handeln: gegen den Preisunterschied zur nächsten
// Stufe. Verletzungen bleiben anteilig, Veteranen bleiben Veteranen.

export function upgradeOption(state, unit) {
  if (!unit) return null;
  const to = own(UPGRADES, unit.type);
  if (!to || unit.carry || unit.cargo) return null;
  const cost = Math.max(1, unitCost(state, unit.owner, to) - unitCost(state, unit.owner, unit.type));
  let reason = null;
  if (!hasTech(state, unit.owner, UNITS[to].tech)) reason = `Technologie fehlt: ${TECHS[UNITS[to].tech].name}`;
  else if (unit.acted || unit.hasMoved) reason = 'Nur zu Beginn des Zuges (vor dem Ziehen)';
  else if (!ownLand(state, unit.owner, unit.q, unit.r)) reason = 'Nur im eigenen Gebiet';
  else if (state.stars[unit.owner] < cost) reason = 'Zu wenig Sterne';
  return { to, cost, ok: !reason, reason };
}

export function upgradeUnit(state, unit, player) {
  if (state.winner) return { ok: false, reason: 'Spiel vorbei' };
  if (!unit || unit.owner !== player) return { ok: false, reason: 'Nicht deine Einheit' };
  const opt = upgradeOption(state, unit);
  if (!opt) return { ok: false, reason: 'Keine höhere Stufe' };
  if (!opt.ok) return { ok: false, reason: opt.reason };
  const frac = unit.hp / hpCap(unit);
  state.stars[player] -= opt.cost;
  unit.type = opt.to;
  unit.hp = Math.max(1, Math.round(frac * hpCap(unit)));
  unit.mp = 0;
  unit.acted = true;
  unit.hasMoved = true;
  return { ok: true, to: opt.to, cost: opt.cost };
}

// --- Bereite Einheiten (Tipps) ---------------------------------------------

// Was eine Einheit in diesem Zug noch sinnvoll tun kann (leer = nichts).
export function unitOptions(state, unit) {
  if (unit.acted && unit.mp <= 0) return [];
  const out = [];
  if (attackTargets(state, unit).length) out.push(hasAbility(unit.type, 'convert') ? 'bekehren' : 'angreifen');
  if (unit.mp > 0 && reachableMap(state, unit).size) out.push('ziehen');
  if (!unit.acted && unit.type === 'settler' && canFound(state, unit, unit.owner).ok) out.push('Stadt gründen');
  if (loadOptions(state, unit).length) out.push('aufnehmen');
  if (unloadOptions(state, unit).length) out.push('absetzen');
  return out;
}

export function idleUnits(state, player) {
  return state.units.filter(u => u.owner === player && unitOptions(state, u).length);
}

// --- Siedeln (Stadtgründung) ------------------------------------------------

export function canFound(state, unit, player) {
  if (state.winner) return { ok: false, reason: 'Spiel vorbei' };
  if (!unit || unit.owner !== player) return { ok: false, reason: 'Nicht deine Einheit' };
  if (unit.type !== 'settler') return { ok: false, reason: 'Kein Siedler' };
  if (terrainAt(state, unit.q, unit.r) !== 'field') return { ok: false, reason: 'Nur auf Feldgründen' };
  if (resourceAt(state, unit.q, unit.r)) return { ok: false, reason: 'Ressourcenfeld' };
  if (improvementAt(state, unit.q, unit.r)) return { ok: false, reason: 'Bebautes Feld' };
  if (campAt(state, unit.q, unit.r)) return { ok: false, reason: 'Söldnerlager' };
  if (cityAt(state, unit.q, unit.r)) return { ok: false, reason: 'Stadt vorhanden' };
  const tooClose = state.cities.some(c => hexDistance(unit.q, unit.r, c.q, c.r) < 2);
  if (tooClose) return { ok: false, reason: 'Zu nah an einer Stadt' };
  // Nicht im Gebiet eines anderen Stamms (sonst nähme die neue Stadt ihm Felder weg).
  const holder = tileCity(state, unit.q, unit.r);
  if (holder && holder.owner && holder.owner !== player) return { ok: false, reason: 'Fremdes Gebiet' };
  return { ok: true };
}

export function foundCity(state, unit, player) {
  const chk = canFound(state, unit, player);
  if (!chk.ok) return chk;
  state.cities.push({ q: unit.q, r: unit.r, owner: player, pop: BASE_CITY_POP, trained: false, isCapital: false });
  state.units = state.units.filter(u => u !== unit);
  updateExplored(state, player);
  return { ok: true };
}

export function techCost(state, techId, player) {
  const t = own(TECHS, techId);
  const cities = citiesFor(state, player).length;
  const discount = state.techs[player].includes('philosophy');
  let cost = researchCost(t.tier, cities, discount, state.techs[player].filter(x => x !== 'basic').length);
  return perkOf(state, player) === 'wisdom' ? Math.max(1, cost - 1) : cost;
}

export function canResearch(state, techId, player) {
  if (state.winner) return { ok: false, reason: 'Spiel vorbei' };
  const t = own(TECHS, techId);
  if (!t) return { ok: false, reason: 'Unbekannte Technologie' };
  if (state.techs[player].includes(techId)) return { ok: false, reason: 'Bereits erforscht' };
  if (t.req && !state.techs[player].includes(t.req)) return { ok: false, reason: 'Voraussetzung fehlt' };
  if (state.stars[player] < techCost(state, techId, player)) return { ok: false, reason: 'Zu wenig Sterne' };
  return { ok: true };
}

export function research(state, techId, player) {
  const chk = canResearch(state, techId, player);
  if (!chk.ok) return chk;
  state.stars[player] -= techCost(state, techId, player);
  state.techs[player].push(techId);
  return { ok: true };
}

// --- Weltgenerierung -------------------------------------------------------

function makeNoise(rand) {
  const grid = new Map();
  const val = (x, y) => {
    const k = x + ',' + y;
    if (!grid.has(k)) grid.set(k, rand());
    return grid.get(k);
  };
  const smooth = t => t * t * (3 - 2 * t);
  const lerp = (a, b, t) => a + (b - a) * t;
  return (x, y, scale) => {
    const fx = x / scale, fy = y / scale;
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tx = smooth(fx - x0), ty = smooth(fy - y0);
    return lerp(
      lerp(val(x0, y0), val(x0 + 1, y0), tx),
      lerp(val(x0, y0 + 1), val(x0 + 1, y0 + 1), tx),
      ty
    );
  };
}

function generateTerrain(rand, mapType = 'continents') {
  const noise = makeNoise(rand);
  const moist = (q, r) => noise(q + 1000, r + 1000, 3.2);
  const t = new Array(MAP_W * MAP_H);
  for (let r = 0; r < MAP_H; r++) {
    for (let q = 0; q < MAP_W; q++) {
      let e = noise(q, r, 5) * 0.62 + noise(q, r, 2.6) * 0.38;
      if (mapType === 'pangaea') {
        // Ein großer Kontinent: zur Mitte hin höher, am Rand Meer.
        const dx = (q - (MAP_W - 1) / 2) / (MAP_W / 2), dy = (r - (MAP_H - 1) / 2) / (MAP_H / 2);
        // sqrt statt hypot: in allen Browsern bitgenau gleich (siehe diamondAngle).
        e = e * 0.55 + (1 - Math.min(1, Math.sqrt(dx * dx + dy * dy))) * 0.55;
      } else if (mapType === 'archipelago') {
        // Viele kleine Inseln: feineres Rauschen, mehr Wasser.
        e = noise(q, r, 2.2) * 0.7 + noise(q, r, 1.4) * 0.3 - 0.06;
      }
      const edge = Math.min(q, r, MAP_W - 1 - q, MAP_H - 1 - r);
      let tile;
      if (edge < 1) tile = 'ocean';
      else if (e < 0.33) tile = 'ocean';
      else if (e < 0.42) tile = 'water';
      else if (e > 0.80) tile = 'mountain';
      else if (moist(q, r) > 0.6) tile = 'forest';
      else tile = 'field';
      // Polarreihen direkt neben dem Ozeanrand vereisen.
      if ((r <= 1 || r >= MAP_H - 2) && tile !== 'ocean' && tile !== 'water') tile = 'ice';
      t[r * MAP_W + q] = tile;
    }
  }
  return t;
}

function floodReachable(state, sq, sr) {
  const seen = new Set([hk(sq, sr)]);
  const queue = [[sq, sr]];
  while (queue.length) {
    const [q, r] = queue.shift();
    for (const [nq, nr] of neighbors(q, r)) {
      const k = hk(nq, nr);
      if (seen.has(k)) continue;
      const tile = terrainAt(state, nq, nr);
      const def = TERRAIN[tile];
      if (!bridgeAt(state, nq, nr) && (!def.walkable || def.enterTech)) continue;
      seen.add(k);
      queue.push([nq, nr]);
    }
  }
  return seen;
}

const isWet = t => t === 'water' || t === 'ocean';

// Achse (0–2), auf der beide gegenüberliegenden Nachbarn begehbares Land
// sind – dort ergibt eine Brücke Sinn. -1, wenn es keine gibt.
function crossingAxis(state, q, r) {
  for (let a = 0; a < 3; a++) {
    const [d1q, d1r] = DIRS[a], [d2q, d2r] = DIRS[a + 3];
    const ok = [[q + d1q, r + d1r], [q + d2q, r + d2r]].every(([nq, nr]) => {
      if (!inBounds(nq, nr)) return false;
      const t = TERRAIN[terrainAt(state, nq, nr)];
      return t.walkable && !t.enterTech;
    });
    if (ok) return a;
  }
  return -1;
}

// Alle Gewässer zu einem zusammenhängenden Netz verbinden: Jeder See bekommt
// einen Kanal (kürzester Weg über Land) zum Meer. Startgebiete bleiben frei.
// Gibt die Kanalfelder zurück.
function connectWater(state, starts) {
  const n = MAP_W * MAP_H;
  const comp = new Int32Array(n).fill(-1);
  const comps = [];
  forEachHex((q, r) => {
    if (!isWet(terrainAt(state, q, r)) || comp[idx(q, r)] >= 0) return;
    const id = comps.length, cells = [[q, r]];
    comp[idx(q, r)] = id;
    for (let i = 0; i < cells.length; i++) {
      for (const [nq, nr] of neighbors(cells[i][0], cells[i][1])) {
        if (comp[idx(nq, nr)] < 0 && isWet(terrainAt(state, nq, nr))) {
          comp[idx(nq, nr)] = id;
          cells.push([nq, nr]);
        }
      }
    }
    comps.push(cells);
  });
  if (comps.length < 2) return [];
  // Das größte Gewässer (der Ozeanring) ist das Hauptnetz.
  let main = 0;
  comps.forEach((c, i) => { if (c.length > comps[main].length) main = i; });
  const inMain = new Uint8Array(n);
  for (const [q, r] of comps[main]) inMain[idx(q, r)] = 1;
  const nearStart = (q, r) => starts.some(([sq, sr]) => hexDistance(q, r, sq, sr) <= 2);
  const channel = [];
  for (let id = 0; id < comps.length; id++) {
    if (id === main) continue;
    // Mehrquellen-Breitensuche vom See aus bis zum Hauptnetz.
    const prev = new Map();
    const queue = [];
    for (const [q, r] of comps[id]) { prev.set(idx(q, r), -1); queue.push([q, r]); }
    let hit = null;
    for (let i = 0; i < queue.length && !hit; i++) {
      const [q, r] = queue[i];
      for (const [nq, nr] of neighbors(q, r)) {
        const k = idx(nq, nr);
        if (prev.has(k)) continue;
        if (inMain[k]) { prev.set(k, idx(q, r)); hit = k; break; }
        if (nearStart(nq, nr) || cityAt(state, nq, nr)) continue;
        prev.set(k, idx(q, r));
        queue.push([nq, nr]);
      }
    }
    if (hit == null) continue;
    // Zurückverfolgen bis zum See (Seefelder haben Vorgänger -1).
    for (let k = prev.get(hit); k !== -1; k = prev.get(k)) {
      if (!isWet(state.terrain[k])) {
        state.terrain[k] = 'water';
        channel.push([k % MAP_W, Math.floor(k / MAP_W)]);
      }
    }
    for (const [q, r] of comps[id]) inMain[idx(q, r)] = 1;
    for (const [q, r] of channel) inMain[idx(q, r)] = 1;
  }
  return channel;
}

// Brücken über Kanäle, wo sie für den Landweg nötig sind, plus ein paar
// natürliche Brücken an 1 Feld breiten Engstellen.
function placeBridges(state, rand, channel, sq, sr) {
  state.bridges = {};
  const candidates = channel
    .map(([q, r]) => ({ q, r, a: crossingAxis(state, q, r) }))
    .filter(c => c.a >= 0);
  for (const c of candidates) state.bridges[hk(c.q, c.r)] = c.a;
  // Erreichbares Land (ohne Brückenfelder selbst) darf nicht schrumpfen.
  const landReach = () => {
    let n = 0;
    for (const k of floodReachable(state, sq, sr)) if (state.bridges[k] == null) n++;
    return n;
  };
  const want = landReach();
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  for (const c of candidates) {
    const k = hk(c.q, c.r);
    delete state.bridges[k];
    if (landReach() < want) state.bridges[k] = c.a;
  }
  forEachHex((q, r) => {
    if (terrainAt(state, q, r) !== 'water' || bridgeAt(state, q, r)) return;
    const a = crossingAxis(state, q, r);
    if (a < 0 || rand() > 0.3) return;
    if (neighbors(q, r).some(([nq, nr]) => bridgeAt(state, nq, nr))) return;
    state.bridges[hk(q, r)] = a;
  });
}

function carveLine(state, q1, r1, q2, r2, wide = true) {
  const steps = Math.max(hexDistance(q1, r1, q2, r2) * (wide ? 2 : 1), 2);
  const offs = wide ? [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1], [1, -1]] : [[0, 0]];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const q = Math.round(q1 + (q2 - q1) * t);
    const r = Math.round(r1 + (r2 - r1) * t);
    for (const [dq, dr] of offs) {
      const nq = q + dq, nr = r + dr;
      if (inBounds(nq, nr)) state.terrain[idx(nq, nr)] = 'field';
    }
  }
}

export function assignTribes(seed, count, chosenTribe = null) {
  const rand = mulberry32((seed ^ 0x9e3779b9) >>> 0);
  const pool = TRIBE_POOL.slice();
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const out = {};
  if (chosenTribe && own(TRIBES, chosenTribe)) {
    out['player_1'] = chosenTribe;
    const rest = pool.filter(t => t !== chosenTribe);
    for (let k = 1; k < count; k++) out['player_' + (k + 1)] = rest[(k - 1) % rest.length];
    return out;
  }
  for (let k = 0; k < count; k++) out['player_' + (k + 1)] = pool[k % pool.length];
  return out;
}

function generateResources(state, rand, centers) {
  const place = (q, r, type) => { state.resources[hk(q, r)] = type; };
  const typesFor = tile => Object.keys(RESOURCES).filter(k => RESOURCES[k].terrain.includes(tile));
  forEachHex((q, r) => {
    const tile = state.terrain[idx(q, r)];
    const opts = typesFor(tile);
    if (!opts.length) return;
    const chance = tile === 'water' ? 0.16 : tile === 'ocean' ? 0.05 : 0.09;
    if (rand() < chance) place(q, r, opts[Math.floor(rand() * opts.length)]);
  });
  for (const [sq, sr] of centers) {
    const tiles = neighbors(sq, sr).filter(([q, r]) =>
      !state.cities.some(c => c.q === q && c.r === r) && typesFor(state.terrain[idx(q, r)]).length
    );
    for (let i = tiles.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
    }
    let made = 0;
    for (const [q, r] of tiles) {
      if (made >= 2) break;
      place(q, r, typesFor(state.terrain[idx(q, r)])[0]);
      made++;
    }
  }
}

let startSeq = 0;
// Startplätze (q, r) je Kartengröße und Spielerzahl, siehe createGame.
const START_TABLE = {small:{"2":[[14,8],[3,3]],"3":[[3,8],[12,8],[10,3]],"4":[[4,3],[13,3],[14,8],[5,8]],"5":[[14,3],[8,3],[6,8],[12,8],[3,6]]},normal:{"2":[[3,3],[22,14]],"3":[[5,14],[16,14],[16,3]],"4":[[10,3],[21,5],[4,12],[15,14]],"5":[[18,6],[5,7],[14,14],[6,14],[13,3]]},large:{"2":[[3,3],[30,18]],"3":[[21,3],[6,18],[21,18]],"4":[[7,16],[18,18],[15,3],[26,5]],"5":[[8,9],[16,16],[17,3],[22,7],[7,18]]}};

// Monoton wie atan2(y, x) (-2 bis 2 statt -π bis π), aber nur mit + − × ÷.
function diamondAngle(x, y) {
  if (y >= 0) return x >= 0 ? y / (x + y || 1) : 1 - x / (-x + y);
  return x < 0 ? -2 - y / (-x - y) : -1 + x / (x - y);
}

/** @returns {GameState} */
export function createGame(seed = Date.now(), playerCount = 4, opts = null) {
  const o = opts && typeof opts === 'object' ? opts : { tribe: opts };
  const tribe = o.tribe;
  const starStart = o.stars != null ? o.stars : START_STARS;
  const rand = mulberry32(seed);
  const count = Math.min(Math.max(playerCount, 2), 5);
  const tribes = assignTribes(seed, count, tribe);
  const mapSize = own(MAP_SIZES, o.mapSize) ? o.mapSize : 'normal';
  const mapType = own(MAP_TYPES, o.mapType) ? o.mapType : 'continents';
  setMapSize(MAP_SIZES[mapSize].w, MAP_SIZES[mapSize].h);
  const state = {
    mapSize, mapType, mapW: MAP_W, mapH: MAP_H,
    terrain: generateTerrain(rand, mapType),
    cities: [], units: [], resources: {}, improvements: {}, bridges: {}, cityMemory: {},
    peace: {}, peaceOffers: [], warCooldown: {}, met: {},
    players: Array.from({ length: count }, (_, k) => 'player_' + (k + 1)),
    tribes,
    stars: {}, techs: {}, explored: {},
    turn: 'player_1', round: 1, winner: null,
    turnLimit: o.turnLimit || null,
    aiLevel: own(AI_LEVELS, o.aiLevel) ? o.aiLevel : 'normal',
    ai: Array.isArray(o.ai) ? o.ai.slice() : [],
    ruins: {}, ruinsBy: {}, history: [],
    rngSeed: (seed ^ 0x5bd1e995) >>> 0
  };
  for (const p of state.players) {
    const tr = TRIBES[tribes[p]];
    const lvl = state.ai.includes(p) ? AI_LEVELS[state.aiLevel] : null;
    if (state.ai.includes(p)) {
      if (!state.persona) state.persona = {};
      const list = Object.keys(PERSONAS);
      state.persona[p] = list[Math.floor(rand() * list.length)];
    }
    state.stars[p] = starStart + (tr ? tr.bonusStars : 0) + (lvl ? lvl.startBonus : 0);
    state.techs[p] = tr ? ['basic', ...tr.startTechs] : ['basic'];
    state.explored[p] = [];
  }

  // Faire Startplätze je Kartengröße und Spielerzahl (vorab berechnet: gleiche
  // Abstände zu den Nachbarn, ähnliches Hinterland, genug Platz). Vorher saßen
  // Spieler 2 und 4 in den stumpfen Ecken nah an allen anderen und verloren
  // deutlich öfter (Ø Platz 2,9 gegenüber 1,9 für Spieler 1).
  const table = START_TABLE[mapSize] && START_TABLE[mapSize][count];
  const corner = [[3, 3], [MAP_W - 4, 3], [MAP_W - 4, MAP_H - 4], [3, MAP_H - 4]];
  const starts = table ? table.map(p => p.slice()) : count === 2 ? [corner[3], corner[1]]
    : count === 3 ? [corner[0], corner[1], corner[3]]
    : count === 4 ? corner
    : [corner[0], corner[1], corner[2], corner[3], [Math.floor(MAP_W / 2), Math.floor(MAP_H / 2)]];
  const clearAround = (q, r, rad) => {
    forEachHex((nq, nr) => {
      if (hexDistance(q, r, nq, nr) <= rad) state.terrain[idx(nq, nr)] = 'field';
    });
  };
  for (const [q, r] of starts) clearAround(q, r, 2);
  // Landwege im Kreis um die Kartenmitte (nicht kreuz und quer) plus eine Diagonale.
  const cx = (MAP_W - 1) / 2 + (MAP_H - 1) / 4, cz = (MAP_H - 1) / 2;
  // Winkel als „Rautenwinkel“ statt atan2: gleiche Reihenfolge, aber nur
  // Grundrechenarten – die rechnet jeder Browser bitgenau gleich, und die
  // Karte einer Herausforderung muss überall dieselbe sein (actionlog.js).
  const ring = starts.slice().sort((a, b) =>
    diamondAngle(a[0] + a[1] / 2 - cx, a[1] - cz) - diamondAngle(b[0] + b[1] / 2 - cx, b[1] - cz));
  // Auf Inselkarten nur schmale Landbrücken, damit es Inseln bleiben.
  const wide = mapType !== 'archipelago';
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    carveLine(state, a[0], a[1], b[0], b[1], wide);
  }
  carveLine(state, ring[0][0], ring[0][1], ring[2 % ring.length][0], ring[2 % ring.length][1], wide);

  const channel = connectWater(state, starts);
  placeBridges(state, rand, channel, starts[0][0], starts[0][1]);

  const reachable = floodReachable(state, starts[0][0], starts[0][1]);

  const candidates = [];
  forEachHex((q, r) => {
    const k = hk(q, r);
    if (!reachable.has(k)) return;
    const def = TERRAIN[state.terrain[idx(q, r)]];
    if (!def.walkable || def.enterTech || bridgeAt(state, q, r)) return;
    candidates.push([q, r]);
  });
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }

  const placeCity = (q, r, owner, pop, isCapital = false) => {
    state.terrain[idx(q, r)] = 'field';
    state.cities.push({ q, r, owner, pop, trained: false, isCapital });
  };

  const centerCities = [];
  for (let k = 0; k < count; k++) {
    const [sq, sr] = starts[k];
    const owner = 'player_' + (k + 1);
    // Die Hauptstadt steht genau im freigeräumten Startgebiet.
    const c = [sq, sr];
    placeCity(c[0], c[1], owner, BASE_CITY_POP, true);
    centerCities.push(c);
  }

  let placed = count;
  // Neutrale Städte mit der Kartenfläche skalieren (Normal: 26×18).
  const maxCities = Math.max(count + 2, Math.round((4 + count * 2) * (MAP_W * MAP_H) / 468));
  for (const [q, r] of candidates) {
    if (placed >= maxCities) break;
    if (state.cities.some(c => c.q === q && c.r === r)) continue;
    if (state.cities.some(c => hexDistance(q, r, c.q, c.r) < 4)) continue;
    if (starts.some(([sq, sr]) => hexDistance(q, r, sq, sr) < 3)) continue;
    placeCity(q, r, null, 1);
    placed++;
  }

  const spawnUnit = (owner, type, q, r) => {
    state.units.push({
      id: `${owner.replace('_', '')}_start_${startSeq++}`,
      owner, type, q, r, hp: maxHp(type), mp: maxMove(state, owner, type),
      hasMoved: false, acted: false
    });
  };
  for (let k = 0; k < count; k++) {
    const owner = 'player_' + (k + 1);
    const city = state.cities.find(c => c.owner === owner);
    const tr = TRIBES[tribes[owner]];
    const units = tr ? tr.startUnits : ['warrior'];
    let first = true;
    for (const type of units) {
      let q = city.q, r = city.r;
      if (!first || unitAt(state, q, r)) {
        // Erst die Nachbarfelder, dann (für Boote) bis zu 2 Felder weit.
        const near = [...neighbors(city.q, city.r)];
        forEachHex((nq, nr) => { if (hexDistance(city.q, city.r, nq, nr) === 2) near.push([nq, nr]); });
        const opts = near.filter(([nq, nr]) =>
          canEnter(state, { owner, type }, terrainAt(state, nq, nr), nq, nr) && !unitAt(state, nq, nr) && !cityAt(state, nq, nr)
        );
        // Kein Platz (z. B. Boot ohne Wasser in der Nähe): Ersatz in Sternen.
        if (!opts.length) { state.stars[owner] += UNITS[type].cost; continue; }
        [q, r] = opts[0];
      }
      spawnUnit(owner, type, q, r);
      first = false;
    }
  }

  generateResources(state, rand, centerCities);
  generateRuins(state, rand);
  placeLighthouses(state);
  // Eigener Zufall für Hügel, Sumpf und Söldnerlager: So bleiben alle übrigen
  // Felder einer Karte (Tages- und Wochenherausforderung) unverändert.
  const extra = mulberry32((seed ^ 0x27d4eb2f) >>> 0);
  addLandscapes(state, extra);
  placeCamps(state, extra, starts[0]);
  startTurn(state);
  recordHistory(state);
  return state;
}

// --- Stadtstufen & Belohnungen ----------------------------------------------

// Bevölkerung erhöhen; jede neu erreichte Stufe (2–5) wartet auf eine
// Belohnungswahl des Besitzers.
export function growCity(state, city, amount = 1) {
  for (let i = 0; i < amount && city.pop < MAX_POP; i++) {
    city.pop += 1;
    if (own(REWARD_CHOICES, city.pop)) {
      if (!city.rewards) city.rewards = {};
      if (!city.pending) city.pending = [];
      if (!city.rewards[city.pop] && !city.pending.includes(city.pop)) city.pending.push(city.pop);
    }
  }
}

export function pendingLevel(city) {
  return city.pending && city.pending.length ? city.pending[0] : null;
}

export function rewardOptions(city) {
  const lvl = pendingLevel(city);
  return (lvl && own(REWARD_CHOICES, lvl)) || [];
}

export function canChooseReward(state, city, id, player) {
  if (state.winner) return { ok: false, reason: 'Spiel vorbei' };
  if (!city || city.owner !== player) return { ok: false, reason: 'Fremde Stadt' };
  const lvl = pendingLevel(city);
  if (!lvl) return { ok: false, reason: 'Keine Belohnung offen' };
  if (!own(REWARD_CHOICES, lvl) || !REWARD_CHOICES[lvl].includes(id)) return { ok: false, reason: 'Nicht wählbar' };
  if (id === 'giant' && state.stars[player] < UNITS.giant.cost) return { ok: false, reason: `Zu wenig Sterne (Riese kostet ${UNITS.giant.cost})` };
  return { ok: true };
}

// Freies Landfeld neben (q, r) für eine neue Landeinheit (z. B. Missionsstart).
export function freeLandAround(state, q, r) {
  for (const [nq, nr] of neighbors(q, r)) {
    const t = TERRAIN[terrainAt(state, nq, nr)];
    if (t && t.walkable && !unitAt(state, nq, nr) && !cityAt(state, nq, nr)) return [nq, nr];
  }
  return null;
}

function freeLandNear(state, q, r, type, owner) {
  const spots = [[q, r], ...neighbors(q, r)];
  for (const [nq, nr] of spots) {
    if (unitAt(state, nq, nr)) continue;
    if (!canEnter(state, { type, owner }, terrainAt(state, nq, nr), nq, nr)) continue;
    if (cityAt(state, nq, nr) && cityAt(state, nq, nr).owner !== owner) continue;
    return [nq, nr];
  }
  return null;
}

let rewardSeq = 0;
function spawnUnitAt(state, owner, type, q, r) {
  const u = {
    id: `${owner.replace('_', '')}_r${Date.now().toString(36)}_${rewardSeq++}`,
    owner, type, q, r, hp: maxHp(type), mp: 0, hasMoved: true, acted: true
  };
  state.units.push(u);
  return u;
}

function revealAround(state, player, q, r, rad) {
  if (!state.explored || !state.explored[player]) return;
  const known = new Set(state.explored[player]);
  const area = new Set();
  forEachHex((nq, nr) => {
    const k = hk(nq, nr);
    if (hexDistance(q, r, nq, nr) > rad) return;
    area.add(k);
    if (!known.has(k)) { known.add(k); state.explored[player].push(k); }
  });
  rememberCities(state, player, area);
}

export function chooseReward(state, city, id, player) {
  const chk = canChooseReward(state, city, id, player);
  if (!chk.ok) return chk;
  const lvl = city.pending.shift();
  city.rewards[lvl] = id;
  /** @type {Array<Object>} */
  const events = [{ kind: 'reward', city, reward: id, level: lvl }];
  if (id === 'resources') state.stars[player] += 5;
  else if (id === 'explorer') revealAround(state, player, city.q, city.r, 4);
  else if (id === 'growth') growCity(state, city, 1);
  else if (id === 'giant') {
    // Ohne freien Platz wird nichts bezahlt.
    const spot = freeLandNear(state, city.q, city.r, 'giant', player);
    if (spot) {
      state.stars[player] -= UNITS.giant.cost;
      spawnUnitAt(state, player, 'giant', spot[0], spot[1]);
    } else events.push({ kind: 'note', text: 'Kein Platz für den Riesen – keine Sterne bezahlt' });
    updateExplored(state, player);
  }
  return { ok: true, events };
}

// --- Zufall (reproduzierbar, im Spielstand gespeichert) ---------------------

function nextRandom(state) {
  state.rngSeed = ((state.rngSeed ?? 1) + 0x6D2B79F5) >>> 0;
  return mulberry32(state.rngSeed)();
}

// --- Ruinen -----------------------------------------------------------------

export function ruinAt(state, q, r) {
  return !!(state.ruins && state.ruins[hk(q, r)]);
}

function pickRuinReward(state) {
  const total = Object.values(RUIN_REWARDS).reduce((a, b) => a + b.weight, 0);
  let x = nextRandom(state) * total;
  for (const [id, def] of Object.entries(RUIN_REWARDS)) {
    x -= def.weight;
    if (x < 0) return id;
  }
  return 'stars';
}

export function claimRuin(state, unit, forced = null) {
  const k = hk(unit.q, unit.r);
  if (!state.ruins || !state.ruins[k]) return null;
  delete state.ruins[k];
  const p = unit.owner;
  if (!state.ruinsBy) state.ruinsBy = {};
  state.ruinsBy[p] = (state.ruinsBy[p] || 0) + 1;
  let reward = forced || pickRuinReward(state);
  let text = '';
  if (reward === 'tech') {
    const open = Object.keys(TECHS)
      .filter(t => !state.techs[p].includes(t) && (!TECHS[t].req || state.techs[p].includes(TECHS[t].req)))
      .sort((a, b) => TECHS[a].tier - TECHS[b].tier);
    if (open.length) {
      const t = open[Math.floor(nextRandom(state) * Math.min(open.length, 4))];
      state.techs[p].push(t);
      text = `Technologie: ${TECHS[t].name}`;
    } else reward = 'stars';
  }
  if (reward === 'unit') {
    const spot = freeLandNear(state, unit.q, unit.r, 'swordsman', p);
    if (spot) { spawnUnitAt(state, p, 'swordsman', spot[0], spot[1]); text = 'Ein Schwertkämpfer schließt sich an'; }
    else reward = 'stars';
  }
  if (reward === 'pop') {
    const mine = citiesFor(state, p).filter(c => c.pop < MAX_POP)
      .sort((a, b) => hexDistance(unit.q, unit.r, a.q, a.r) - hexDistance(unit.q, unit.r, b.q, b.r));
    if (mine.length) { growCity(state, mine[0], 1); text = '+1 Bevölkerung in der nächsten Stadt'; }
    else reward = 'stars';
  }
  if (reward === 'reveal') {
    revealAround(state, p, unit.q, unit.r, 5);
    text = 'Die Umgebung wird aufgedeckt';
  }
  if (reward === 'stars') {
    state.stars[p] += RUIN_STARS;
    text = `+${RUIN_STARS} Sterne`;
  }
  return { kind: 'ruin', reward, text, player: p, q: unit.q, r: unit.r };
}

function generateRuins(state, rand) {
  state.ruins = {};
  const want = Math.round((MAP_W * MAP_H) / 60);
  const spots = [];
  forEachHex((q, r) => {
    const tile = state.terrain[idx(q, r)];
    if (tile !== 'field' && tile !== 'forest') return;
    if (state.resources[hk(q, r)]) return;
    if (state.cities.some(c => hexDistance(q, r, c.q, c.r) < 3)) return;
    spots.push([q, r]);
  });
  for (let i = spots.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [spots[i], spots[j]] = [spots[j], spots[i]];
  }
  for (const [q, r] of spots) {
    if (Object.keys(state.ruins).length >= want) break;
    if (Object.keys(state.ruins).some(k => { const [a, b] = k.split(',').map(Number); return hexDistance(q, r, a, b) < 3; })) continue;
    state.ruins[hk(q, r)] = true;
  }
}

// --- Monumente ------------------------------------------------------------------

// Fortschritt zu einem Monument: [erreicht, benötigt] (für Anzeige und Freischaltung).
export function monumentProgress(state, player, type) {
  const mine = citiesFor(state, player);
  switch (type) {
    case 'm_wisdom': return [(state.techs[player] || []).filter(t => t !== 'basic').length, 20];
    case 'm_valor': return [(state.killsBy && state.killsBy[player]) || 0, 10];
    case 'm_eye': return [lighthouseCount(state, player), lighthouseKeys(state).length || 4];
    case 'm_treasury': return [state.stars[player] || 0, 100];
    case 'm_park': return [mine.filter(c => c.pop >= MAX_POP).length, 3];
    case 'm_palace': return [mine.length, 8];
    default: return [0, 1];
  }
}

function monumentAchieved(state, player, type) {
  if (type === 'm_eye' && !lighthouseKeys(state).length) return false;
  const [have, need] = monumentProgress(state, player, type);
  return have >= need;
}

// Neu erreichte Erfolge dauerhaft freischalten; gibt die neuen Monumente zurück.
export function checkMonuments(state, player) {
  if (!state.monumentsUnlocked) state.monumentsUnlocked = {};
  if (!state.monumentsBuilt) state.monumentsBuilt = {};
  const have = state.monumentsUnlocked[player] || (state.monumentsUnlocked[player] = []);
  if (!state.monumentsBuilt[player]) state.monumentsBuilt[player] = [];
  const fresh = Object.keys(MONUMENTS).filter(t => !have.includes(t) && monumentAchieved(state, player, t));
  have.push(...fresh);
  return fresh;
}

// Freigeschaltet und noch nicht errichtet.
export function monumentReady(state, player, type) {
  return !!(state.monumentsUnlocked && (state.monumentsUnlocked[player] || []).includes(type) &&
    !((state.monumentsBuilt && state.monumentsBuilt[player]) || []).includes(type));
}

export function readyMonuments(state, player) {
  return Object.keys(MONUMENTS).filter(t => monumentReady(state, player, t));
}

// --- Sonderregeln (Wochen-Herausforderung) -----------------------------------

export function applyWeeklyRule(state, rule) {
  state.weeklyRule = rule;
  if (rule === 'clearsky') {
    state.noFog = true;
    const all = [];
    forEachHex((q, r) => all.push(hk(q, r)));
    for (const p of state.players) state.explored[p] = all.slice();
  } else if (rule === 'fortress') {
    for (const c of state.cities) c.rewards = { ...(c.rewards || {}), 3: 'wall' };
  } else if (rule === 'riches') {
    for (const p of state.players) state.stars[p] = Math.max(state.stars[p], 25);
  } else if (rule === 'seafarers') {
    for (const p of state.players) for (const t of ['fishing', 'sailing']) if (!state.techs[p].includes(t)) state.techs[p].push(t);
  } else if (rule === 'titans') {
    for (const c of state.cities.filter(c => c.isCapital && c.owner)) {
      const spot = freeLandNear(state, c.q, c.r, 'giant', c.owner);
      if (spot) spawnUnitAt(state, c.owner, 'giant', spot[0], spot[1]);
    }
  } else if (rule === 'blitz') {
    state.turnLimit = 20;
  }
}

// --- Leuchttürme ---------------------------------------------------------------

function placeLighthouses(state) {
  state.lighthouses = {};
  for (const [q, r] of [[0, 0], [MAP_W - 1, 0], [MAP_W - 1, MAP_H - 1], [0, MAP_H - 1]]) {
    state.terrain[idx(q, r)] = 'ocean';
    state.lighthouses[hk(q, r)] = [];
  }
}

export function lighthouseKeys(state) {
  return Object.keys(state.lighthouses || {});
}

export function lighthouseFound(state, player, key) {
  return !!(state.lighthouses && state.lighthouses[key] && state.lighthouses[key].includes(player));
}

export function lighthouseCount(state, player) {
  return lighthouseKeys(state).filter(k => lighthouseFound(state, player, k)).length;
}

// Erreicht: Einheit steht auf dem Turm oder daneben. Jeder Stamm einmal je Turm.
export function claimLighthouse(state, unit) {
  const p = unit.owner;
  for (const key of lighthouseKeys(state)) {
    if (lighthouseFound(state, p, key)) continue;
    const [q, r] = key.split(',').map(Number);
    if (hexDistance(q, r, unit.q, unit.r) > 1) continue;
    state.lighthouses[key].push(p);
    state.stars[p] += LIGHTHOUSE.stars;
    revealAround(state, p, q, r, LIGHTHOUSE.reveal);
    let text = `Leuchtturm erreicht: +${LIGHTHOUSE.stars} Sterne`;
    const found = lighthouseCount(state, p);
    if (found === lighthouseKeys(state).length) {
      state.stars[p] += LIGHTHOUSE.allBonus;
      text = `Alle Leuchttürme gefunden: +${LIGHTHOUSE.stars + LIGHTHOUSE.allBonus} Sterne`;
    } else text += ` (${found}/${lighthouseKeys(state).length})`;
    return { kind: 'lighthouse', text, player: p, q, r };
  }
  return null;
}

// --- Hügel und Sumpf --------------------------------------------------------------
// Werden erst nach allem anderen gesetzt und nur auf freie Felder abseits der
// Städte, damit Startgebiete und bestehende Karten gleich bleiben.

function emptyTile(state, q, r) {
  const k = hk(q, r);
  return !(state.resources && state.resources[k]) && !(state.ruins && state.ruins[k]) &&
    !(state.improvements && state.improvements[k]) && !(state.lighthouses && state.lighthouses[k] != null) &&
    !(state.camps && state.camps[k]) && !bridgeAt(state, q, r) && !roadAt(state, q, r) && !unitAt(state, q, r) &&
    !state.cities.some(c => hexDistance(q, r, c.q, c.r) <= (c.isCapital ? 2 : 1));
}

function addLandscapes(state, rand) {
  const near = (q, r, list) => neighbors(q, r).some(([nq, nr]) => list.includes(terrainAt(state, nq, nr)));
  const plan = [];
  forEachHex((q, r) => {
    const roll = rand();
    if (terrainAt(state, q, r) !== 'field' || !emptyTile(state, q, r)) return;
    if (roll < (near(q, r, ['mountain']) ? LANDSCAPE.hillsNearMountain : LANDSCAPE.hills)) plan.push([q, r, 'hills']);
    else if (roll > 1 - (near(q, r, ['water']) ? LANDSCAPE.swampNearWater : LANDSCAPE.swamp)) plan.push([q, r, 'swamp']);
  });
  // Erst sammeln, dann setzen: Neue Hügel sollen nicht weitere nach sich ziehen.
  for (const [q, r, t] of plan) state.terrain[idx(q, r)] = t;
}

// --- Söldnerlager -----------------------------------------------------------------

export function campAt(state, q, r) {
  return (state.camps && state.camps[hk(q, r)]) || null;
}

export function mercCost(type) {
  return UNITS[type].cost + MERC.extra;
}

function placeCamps(state, rand, start) {
  state.camps = {};
  const want = MERC.count[state.mapSize] || MERC.count.normal;
  const reach = floodReachable(state, start[0], start[1]);
  const spots = [];
  forEachHex((q, r) => {
    const t = terrainAt(state, q, r);
    if ((t !== 'field' && t !== 'hills') || !reach.has(hk(q, r)) || !emptyTile(state, q, r)) return;
    const gap = Math.min(...state.cities.map(c => hexDistance(q, r, c.q, c.r)));
    if (gap >= MERC.minDist - 1) spots.push([q, r, gap >= MERC.minDist]);
  });
  for (let i = spots.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [spots[i], spots[j]] = [spots[j], spots[i]];
  }
  // Weit von Städten entfernte Plätze zuerst; auf vollen Karten auch etwas näher.
  spots.sort((a, b) => b[2] - a[2]);
  let made = 0;
  for (const [q, r] of spots) {
    if (made >= want) break;
    if (Object.keys(state.camps).some(k => { const [cq, cr] = k.split(',').map(Number); return hexDistance(q, r, cq, cr) < 4; })) continue;
    state.camps[hk(q, r)] = { type: MERC.types[Math.floor(rand() * MERC.types.length)], used: [] };
    made++;
  }
}

// Kann die Einheit auf ihrem Feld Söldner anwerben? null = hier gibt es nichts.
export function hireOption(state, unit) {
  if (!unit || unit.carry || hasAbility(unit.type, 'water') || isAir(unit.type)) return null;
  const camp = campAt(state, unit.q, unit.r);
  if (!camp || !own(UNITS, camp.type)) return null;
  const p = unit.owner;
  const cost = mercCost(camp.type);
  const base = { type: camp.type, cost, q: unit.q, r: unit.r };
  if (state.winner) return { ...base, ok: false, reason: 'Spiel vorbei' };
  if (camp.used.includes(p)) return { ...base, ok: false, reason: 'Hier schon angeworben' };
  if (unit.acted) return { ...base, ok: false, reason: 'Hat schon gehandelt' };
  if ((state.stars[p] || 0) < cost) return { ...base, ok: false, reason: 'Zu wenig Sterne' };
  if (!freeLandNear(state, unit.q, unit.r, camp.type, p)) return { ...base, ok: false, reason: 'Kein freies Feld daneben' };
  return { ...base, ok: true };
}

export function hireMercenary(state, unit, player) {
  if (!unit || unit.owner !== player || state.turn !== player) return { ok: false, reason: 'Fremde Einheit' };
  const o = hireOption(state, unit);
  if (!o) return { ok: false, reason: 'Kein Söldnerlager' };
  if (!o.ok) return o;
  const [q, r] = freeLandNear(state, unit.q, unit.r, o.type, player);
  state.stars[player] -= o.cost;
  campAt(state, unit.q, unit.r).used.push(player);
  const merc = spawnUnitAt(state, player, o.type, q, r);
  unit.acted = true;
  unit.mp = 0;
  unit.hasMoved = true;
  countStat(state, 'mercsBy', player);
  updateExplored(state, player);
  return { ok: true, unit: merc, type: o.type, cost: o.cost };
}

// --- Punkte, Verlauf, Spielende ---------------------------------------------

export function score(state, player) {
  let s = 0;
  const mine = citiesFor(state, player);
  const imps = new Set();
  for (const c of mine) {
    s += SCORE.city + SCORE.pop * c.pop + SCORE.reward * Object.keys(c.rewards || {}).length;
    for (const [q, r] of cityTiles(state, c)) if (improvementAt(state, q, r)) imps.add(hk(q, r));
  }
  s += SCORE.improvement * imps.size;
  s += SCORE.tech * Math.max(0, (state.techs[player] || []).filter(t => t !== 'basic').length);
  for (const u of state.units) if (u.owner === player) s += SCORE.unitCost * UNITS[u.carry || u.type].cost;
  s += SCORE.explored * ((state.explored && state.explored[player]) ? state.explored[player].length : 0);
  s += SCORE.ruin * ((state.ruinsBy && state.ruinsBy[player]) || 0);
  s += SCORE.lighthouse * lighthouseCount(state, player);
  s += SCORE.monument * ((state.monumentsBuilt && state.monumentsBuilt[player]) || []).length;
  return s;
}

export function scoreBreakdown(state, player) {
  return {
    score: score(state, player),
    cities: citiesFor(state, player).length,
    pop: citiesFor(state, player).reduce((a, c) => a + c.pop, 0),
    units: state.units.filter(u => u.owner === player).length,
    techs: (state.techs[player] || []).filter(t => t !== 'basic').length,
    explored: (state.explored && state.explored[player]) ? state.explored[player].length : 0,
    ruins: (state.ruinsBy && state.ruinsBy[player]) || 0,
    lighthouses: lighthouseCount(state, player)
  };
}

// --- Wiederholung ---------------------------------------------------------------
// Pro Runde ein kompakter Schnappschuss: Städte [q, r, Besitzer, Bevölkerung],
// Einheiten [q, r, Besitzer, Art, Nummer], dazu nur die Änderungen an Gebäuden
// und Wegen. Besitzer = Index in players (-1 neutral), Art = Index in UNITS.
const UNIT_KEYS = Object.keys(UNITS);
const unitKey = t => (Number.isInteger(t) && UNIT_KEYS[t]) || 'warrior';
const lastFrameBase = new WeakMap();

export function recordFrame(state) {
  if (!state.replay) state.replay = [];
  const pl = players(state);
  const ownerIdx = o => (o ? pl.indexOf(o) : -1);
  if (!state.ridSeq) state.ridSeq = 0;
  for (const u of state.units) if (u.rid == null) u.rid = ++state.ridSeq;
  const frame = {
    r: state.round,
    c: state.cities.map(c => [c.q, c.r, ownerIdx(c.owner), c.pop]),
    u: state.units.map(u => [u.q, u.r, ownerIdx(u.owner), UNIT_KEYS.indexOf(u.type), u.rid])
  };
  // Gebäude und Wege nur als Änderung zum letzten Schnappschuss (nach dem Laden
  // eines Spielstands einmal vollständig).
  const imps = state.improvements || {}, roads = state.roads || {};
  const last = state.replay[state.replay.length - 1];
  const replacing = !!(last && last.r === frame.r);
  const memo = lastFrameBase.get(state);
  // Wird der Schnappschuss derselben Runde ersetzt, gilt die Basis davor.
  let prev = memo ? (replacing ? memo.before : memo.now) : null;
  if (!prev && (replacing ? state.replay.length === 1 : state.replay.length === 0)) prev = { imps: {}, roads: {} };
  const base = prev || { imps: {}, roads: {} };
  const add = {}, gone = [], roadAdd = [], roadGone = [];
  for (const [k, v] of Object.entries(imps)) if (base.imps[k] !== v) add[k] = v;
  for (const k of Object.keys(base.imps)) if (!(k in imps)) gone.push(k);
  for (const k of Object.keys(roads)) if (!base.roads[k]) roadAdd.push(k);
  for (const k of Object.keys(base.roads)) if (!roads[k]) roadGone.push(k);
  if (!prev) frame.full = 1;
  if (Object.keys(add).length) frame.i = add;
  if (gone.length) frame.x = gone;
  if (roadAdd.length) frame.w = roadAdd;
  if (roadGone.length) frame.y = roadGone;
  lastFrameBase.set(state, { before: prev, now: { imps: { ...imps }, roads: { ...roads } } });
  if (replacing) state.replay[state.replay.length - 1] = frame;
  else state.replay.push(frame);
  // Obergrenze: sehr lange Partien behalten jede zweite frühe Runde. Die
  // Gebäude- und Wegänderungen eines entfallenden Schnappschusses gehen in den
  // nächsten über, sonst fehlten sie beim Nachbauen (replayState).
  const n = state.replay.length;
  if (n > 150) {
    const kept = [];
    for (let i = 0; i < n; i++) {
      if (i % 2 === 0 || i > n - 50) kept.push(state.replay[i]);
      else state.replay[i + 1] = mergeFrameChanges(state.replay[i], state.replay[i + 1]);
    }
    state.replay = kept;
  }
}

// Änderungen zweier aufeinanderfolgender Schnappschüsse zu einer zusammenfassen
// (Felder und Einheiten gelten vom späteren).
function mergeFrameChanges(a, b) {
  if (b.full) return b;
  const { i: _i, x: _x, w: _w, y: _y, ...out } = b;
  if (a.full) out.full = 1;
  const bGone = new Set(b.x || []), bRoadGone = new Set(b.y || []);
  const imps = {};
  for (const [k, v] of Object.entries(a.i || {})) if (!bGone.has(k)) imps[k] = v;
  Object.assign(imps, b.i || {});
  const gone = [...new Set([...(a.x || []), ...(b.x || [])])].filter(k => !Object.hasOwn(imps, k));
  const roads = [...new Set([...(a.w || []).filter(k => !bRoadGone.has(k)), ...(b.w || [])])];
  const roadSet = new Set(roads);
  const roadGone = [...new Set([...(a.y || []), ...(b.y || [])])].filter(k => !roadSet.has(k));
  if (Object.keys(imps).length) out.i = imps;
  if (gone.length) out.x = gone;
  if (roads.length) out.w = roads;
  if (roadGone.length) out.y = roadGone;
  return out;
}

// Spielstand für Schnappschuss i nachbauen (Gelände, Brücken usw. vom aktuellen
// Stand; Städte, Einheiten, Gebäude und Wege aus der Wiederholung).
export function replayState(state, index) {
  const frames = state.replay || [];
  const fi = Math.max(0, Math.min(frames.length - 1, index));
  const f = frames[fi];
  if (!f) return state;
  const pl = players(state);
  const owner = i => (Number.isInteger(i) && i >= 0 && pl[i]) || null;
  const imps = {}, roads = {};
  for (let k = 0; k <= fi; k++) {
    const fr = frames[k];
    if (fr.full) { for (const key of Object.keys(imps)) delete imps[key]; for (const key of Object.keys(roads)) delete roads[key]; }
    Object.assign(imps, fr.i || {});
    for (const key of fr.x || []) delete imps[key];
    for (const key of fr.w || []) roads[key] = true;
    for (const key of fr.y || []) delete roads[key];
  }
  return {
    ...state,
    round: f.r,
    winner: null,
    improvements: imps,
    roads,
    cities: f.c.map(([q, r, o, pop]) => ({ q, r, owner: owner(o), pop, isCapital: !!(cityAt(state, q, r) || {}).isCapital })),
    units: f.u.map(([q, r, o, t, rid]) => ({ id: 'replay_' + rid, q, r, owner: owner(o), type: unitKey(t), hp: maxHp(unitKey(t)), mp: 0, hasMoved: true, acted: true })),
    noFog: true
  };
}

export function recordHistory(state, final = false) {
  recordFrame(state);
  if (!state.history) state.history = [];
  const entry = { round: state.round, scores: {} };
  for (const p of players(state)) entry.scores[p] = score(state, p);
  const last = state.history[state.history.length - 1];
  if (last && last.round === entry.round) state.history[state.history.length - 1] = entry;
  else state.history.push(entry);
  if (final) state.finalScores = entry.scores;
}

export function finishByScore(state) {
  state.round = state.turnLimit;
  recordHistory(state, true);
  const ranked = players(state).filter(p => alive(state, p))
    .sort((a, b) => state.finalScores[b] - state.finalScores[a]);
  state.winner = ranked[0] || null;
  state.endReason = 'score';
}

export function ranking(state) {
  const sc = state.finalScores || Object.fromEntries(players(state).map(p => [p, score(state, p)]));
  return players(state).slice().sort((a, b) => sc[b] - sc[a]).map(p => ({ player: p, score: sc[p] }));
}
