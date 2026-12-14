// @ts-check
// Einheitenmodelle (aus render.js ausgelagert, unverändert).

import * as THREE from 'three';
import { hasAbility } from './config.js';
import { geo, mat, freshMat, flameMat, burnerMat, airShadowMat, SKIN, DARK, WOOD, WOOD_DARK, STEEL, IRON, box, cyl, cone, ico } from './model-kit.js';
// --- Einheitenmodelle ------------------------------------------------------------
// Alle Modelle blicken in +x-Richtung (für das Drehen in Lauf-/Angriffsrichtung).
// Waffen, Schilde und Segel hängen an Händen bzw. Masten, nichts schwebt frei.


// Wer mitfährt: eingeschiffte Landeinheit im Boot oder Fracht im Lastenballon.
export function passengerOf(u) {
  return u.carry || (u.cargo && u.cargo.type) || null;
}

const PLUME = { red: 0xdc2626, white: 0xf5f5f4, gold: 0xeab308 };

export function unitBody(type, color, passenger = null, plume = null) {
  const g = new THREE.Group();
  const teamMats = [];
  const teamMat = () => {
    const m = freshMat(color);
    teamMats.push(m);
    return m;
  };
  const put = (parent, geometry, material, x, y, z) => {
    const m = new THREE.Mesh(geometry, material);
    m.position.set(x, y, z);
    m.castShadow = true;
    parent.add(m);
    return m;
  };

  // Figur mit Beinen, Rumpf, Kopf und zwei Armen. Gibt die Hand-Gruppen
  // zurück: Was dort angehängt wird, steht aufrecht und sitzt in der Hand.
  const person = ({ y0 = 0, scale = 1, legs = true, robe = false, armR = 0.7, armL = 0.7, torso = null } = {}) => {
    const p = new THREE.Group();
    p.position.y = y0;
    p.scale.setScalar(scale);
    g.add(p);
    if (legs && !robe) {
      for (const z of [-0.05, 0.05]) put(p, box(0.07, 0.17, 0.07), mat(DARK), 0, 0.085, z);
    }
    if (robe) put(p, cone(0.17, 0.42, 7), torso || teamMat(), 0, 0.21, 0);
    else put(p, cyl(0.1, 0.12, 0.24), torso || teamMat(), 0, 0.29, 0);
    put(p, ico(0.085), mat(SKIN), 0, 0.49, 0);
    // Helmbusch (Kosmetik) über dem Kopf.
    if (plume && PLUME[plume]) put(p, cone(0.035, 0.14, 4), mat(PLUME[plume]), -0.02, 0.7, 0).rotation.z = 0.35;
    const hand = (side, swing) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(0, 0.38, 0.15 * side);
      shoulder.rotation.z = swing;
      p.add(shoulder);
      put(shoulder, box(0.055, 0.2, 0.055), teamMat(), 0, -0.1, 0);
      const h = new THREE.Group();
      h.position.set(0, -0.2, 0);
      h.rotation.z = -swing; // Hand-Raum wieder aufrecht
      shoulder.add(h);
      return h;
    };
    return { p, right: hand(1, armR), left: hand(-1, armL), headY: 0.49 };
  };
  const helmet = (pp, c = 0xc3c8d0, h = 0.14) => put(pp.p, cone(0.1, h, 6), mat(c), 0, pp.headY + 0.08, 0);
  const sword = (hand, len = 0.32) => {
    const blade = put(hand, box(len, 0.035, 0.03), mat(STEEL), len / 2 + 0.02, 0, 0);
    put(hand, box(0.025, 0.03, 0.1), mat(WOOD_DARK), 0.01, 0, 0);
    hand.rotation.z += 0.6; // Klinge schräg nach oben
    return blade;
  };
  const spear = (hand, len = 0.6) => {
    put(hand, box(0.025, len, 0.025), mat(WOOD), 0, len * 0.3, 0);
    put(hand, cone(0.035, 0.09, 4), mat(STEEL), 0, len * 0.8 + 0.04, 0);
  };
  const horse = c => {
    put(g, box(0.44, 0.17, 0.17), mat(c), 0, 0.3, 0);
    for (const x of [-0.16, 0.16]) for (const z of [-0.06, 0.06]) put(g, box(0.05, 0.23, 0.05), mat(c), x, 0.115, z);
    const neck = put(g, box(0.09, 0.2, 0.09), mat(c), 0.2, 0.43, 0);
    neck.rotation.z = -0.5;
    put(g, box(0.17, 0.08, 0.08), mat(c), 0.3, 0.52, 0);
    put(g, box(0.1, 0.04, 0.04), mat(DARK), -0.25, 0.34, 0).rotation.z = 0.6;
  };
  // Kleine Mitfahrer-Figur (Rumpf in Teamfarbe, Kopf, Helm) auf Deck oder im Korb.
  const rider = (y, x) => {
    put(g, box(0.07, 0.11, 0.08), teamMat(), x, y + 0.055, 0);
    put(g, ico(0.035), mat(SKIN), x, y + 0.14, 0);
    put(g, cone(0.04, 0.05, 6), mat(0x9ca3af), x, y + 0.18, 0);
  };
  const hull = (len, wid, h, c) => {
    put(g, box(len, h, wid), mat(c), 0, h / 2 + 0.02, 0);
    const bow = put(g, cone(wid / 2, wid * 0.8, 4), mat(c), len / 2 + wid * 0.35, h / 2 + 0.02, 0);
    bow.rotation.z = -Math.PI / 2;
    bow.rotation.x = Math.PI / 4;
    bow.scale.set(1, 1, h / wid * 1.4);
    return h + 0.02;
  };
  // Masten stehen auf einem Gelenk am Fuß: unter Brücken werden sie umgelegt.
  const masts = [];
  const mast = (x, base, h, sailW, sailH) => {
    const hinge = new THREE.Group();
    hinge.position.set(x, base, 0);
    g.add(hinge);
    put(hinge, cyl(0.018, 0.022, h, 5), mat(WOOD_DARK), 0, h / 2, 0);
    put(hinge, box(0.02, sailH, sailW), teamMat(), 0.025, h - sailH / 2 - 0.04, 0);
    masts.push(hinge);
    return hinge;
  };

  if (type === 'warrior') {
    const pp = person();
    helmet(pp);
    sword(pp.right, 0.26);
    put(pp.left, cyl(0.1, 0.1, 0.025, 8), mat(WOOD), 0.03, 0.02, 0).rotation.z = Math.PI / 2;
  } else if (type === 'archer') {
    const pp = person({ armL: 1.2 });
    put(pp.p, cone(0.1, 0.13, 6), mat(0x4d7c3a), 0, pp.headY + 0.07, 0);
    // Bogen senkrecht in der linken Hand, Wölbung nach vorn.
    // Nach der Drehung liegt der Griff (Bogenmitte) bei +r: um -r versetzen,
    // damit er genau in der Hand sitzt; die Sehne verbindet die Enden.
    const r = 0.17;
    const bow = put(pp.left, geo('bowArc', () => new THREE.TorusGeometry(r, 0.015, 4, 10, Math.PI)), mat(WOOD), -r + 0.03, 0, 0);
    bow.rotation.z = -Math.PI / 2;
    put(pp.left, box(0.006, r * 2, 0.006), mat(0xeeeeee), -r + 0.03, 0, 0);
    // Köcher auf dem Rücken.
    put(pp.p, cyl(0.04, 0.035, 0.22, 6), mat(WOOD_DARK), -0.12, 0.33, 0.04).rotation.z = 0.3;
  } else if (type === 'rider') {
    horse(0x7a5230);
    const pp = person({ y0: 0.27, legs: false });
    spear(pp.right, 0.55);
  } else if (type === 'defender') {
    const pp = person({ armL: 1.0 });
    helmet(pp, 0x9ca3af, 0.12);
    put(pp.left, box(0.04, 0.32, 0.26), teamMat(), 0.04, 0.04, 0.05);
    spear(pp.right, 0.62);
  } else if (type === 'swordsman') {
    const pp = person({ scale: 1.15, torso: mat(IRON) });
    helmet(pp, 0xc3c8d0, 0.16);
    for (const z of [-0.12, 0.12]) put(pp.p, box(0.12, 0.05, 0.08), teamMat(), 0, 0.4, z);
    put(pp.p, box(0.13, 0.12, 0.18), teamMat(), 0.02, 0.26, 0); // Wappenrock
    sword(pp.right, 0.4);
  } else if (type === 'pikeman') {
    const pp = person({ armR: 0.2 });
    put(pp.p, cyl(0.13, 0.13, 0.02, 8), mat(0x9ca3af), 0, pp.headY + 0.06, 0); // Eisenhut mit Krempe
    put(pp.p, cone(0.08, 0.08, 8), mat(0x9ca3af), 0, pp.headY + 0.1, 0);
    put(pp.p, box(0.13, 0.16, 0.19), teamMat(), 0.01, 0.27, 0); // Wappenrock
    // Lange Pike, schräg nach vorn gesenkt.
    put(pp.right, box(0.025, 1.0, 0.025), mat(WOOD), 0, 0.3, 0);
    put(pp.right, cone(0.03, 0.12, 4), mat(STEEL), 0, 0.85, 0);
    pp.right.rotation.z -= 0.55;
  } else if (type === 'crossbow') {
    const pp = person({ armL: 1.4, armR: 1.4 });
    put(pp.p, cone(0.11, 0.1, 6), mat(0x6b4a2b), 0, pp.headY + 0.06, 0); // Kappe
    put(pp.p, box(0.13, 0.15, 0.19), teamMat(), 0.01, 0.27, 0);
    // Armbrust waagerecht vor dem Körper: Schaft und quer liegender Bogen.
    const xb = new THREE.Group();
    xb.position.set(0.17, 0.36, 0);
    g.add(xb);
    put(xb, box(0.26, 0.04, 0.04), mat(WOOD_DARK), 0, 0, 0);
    put(xb, box(0.03, 0.03, 0.24), mat(STEEL), 0.11, 0, 0);
    put(xb, box(0.005, 0.005, 0.22), mat(0xeeeeee), 0.02, 0.01, 0);
    put(pp.p, cyl(0.035, 0.03, 0.18, 6), mat(WOOD_DARK), -0.11, 0.3, 0.06).rotation.z = 0.25; // Bolzenköcher
  } else if (type === 'paladin') {
    horse(0xd6d3d1);
    // Pferdedecke in Teamfarbe, bis fast zum Boden.
    put(g, box(0.36, 0.14, 0.21), teamMat(), 0, 0.26, 0);
    const pp = person({ y0: 0.29, legs: false, torso: mat(STEEL) });
    helmet(pp, STEEL, 0.19);
    put(pp.p, cone(0.03, 0.1, 4), teamMat(), 0, pp.headY + 0.22, 0); // Helmbusch
    put(pp.right, box(0.68, 0.035, 0.035), mat(0xf0f3f7), 0.22, 0, 0);
    put(pp.right, cone(0.04, 0.11, 4), mat(STEEL), 0.6, 0, 0).rotation.z = -Math.PI / 2;
    put(pp.left, box(0.03, 0.22, 0.17), mat(0xf5f5f4), 0.03, 0, 0); // Schild mit Kreuz
    put(pp.left, box(0.035, 0.16, 0.035), teamMat(), 0.035, 0, 0);
    put(pp.left, box(0.035, 0.035, 0.12), teamMat(), 0.035, 0.03, 0);
  } else if (type === 'catapult') {
    put(g, box(0.46, 0.08, 0.3), mat(WOOD), 0, 0.13, 0);
    put(g, box(0.4, 0.02, 0.22), teamMat(), 0, 0.18, 0);
    for (const x of [-0.15, 0.15]) for (const z of [-0.17, 0.17]) {
      put(g, cyl(0.08, 0.08, 0.04, 8), mat(0x4a4038), x, 0.08, z).rotation.x = Math.PI / 2;
    }
    for (const z of [-0.09, 0.09]) put(g, box(0.05, 0.2, 0.04), mat(WOOD_DARK), 0, 0.27, z);
    // Wurfarm mit Schale und Stein – gespannt nach hinten geneigt.
    const arm = new THREE.Group();
    arm.position.set(0, 0.33, 0);
    arm.rotation.z = 0.7;
    g.add(arm);
    put(arm, box(0.04, 0.42, 0.04), mat(WOOD_DARK), 0, 0.17, 0);
    put(arm, box(0.1, 0.03, 0.1), mat(WOOD_DARK), 0, 0.38, 0);
    put(arm, ico(0.06), mat(0x9b9b94), 0, 0.44, 0);
    put(g, box(0.02, 0.3, 0.02), mat(WOOD_DARK), -0.2, 0.32, -0.12);
    put(g, box(0.1, 0.07, 0.015), teamMat(), -0.15, 0.43, -0.12);
  } else if (type === 'mindbender') {
    const pp = person({ robe: true, armR: 0.3 });
    put(pp.p, cone(0.1, 0.16, 6), teamMat(), 0, pp.headY + 0.08, 0);
    put(pp.right, box(0.025, 0.55, 0.025), mat(WOOD), 0, 0.12, 0);
    put(pp.right, ico(0.06), mat(0xe0b84d), 0, 0.42, 0);
  } else if (type === 'knight') {
    horse(0x5b4636);
    put(g, box(0.3, 0.05, 0.2), teamMat(), 0, 0.4, 0); // Satteldecke
    const pp = person({ y0: 0.29, legs: false, torso: mat(IRON) });
    helmet(pp, STEEL, 0.17);
    // Lanze waagerecht nach vorn.
    put(pp.right, box(0.62, 0.03, 0.03), mat(0xf0f3f7), 0.2, 0, 0);
    put(pp.right, cone(0.035, 0.1, 4), mat(STEEL), 0.55, 0, 0).rotation.z = -Math.PI / 2;
    put(pp.left, box(0.03, 0.18, 0.14), teamMat(), 0.03, 0, 0);
  } else if (type === 'horsearcher') {
    horse(0x8a6a44);
    put(g, box(0.28, 0.04, 0.19), teamMat(), 0, 0.4, 0); // Satteldecke
    const pp = person({ y0: 0.27, legs: false, armL: 1.2 });
    put(pp.p, cone(0.1, 0.13, 6), mat(0x4d7c3a), 0, pp.headY + 0.07, 0);
    const r = 0.15;
    const bow = put(pp.left, geo('bowArc2', () => new THREE.TorusGeometry(r, 0.014, 4, 10, Math.PI)), mat(WOOD), -r + 0.03, 0, 0);
    bow.rotation.z = -Math.PI / 2;
    put(pp.left, box(0.006, r * 2, 0.006), mat(0xeeeeee), -r + 0.03, 0, 0);
    put(g, cyl(0.035, 0.03, 0.2, 6), mat(WOOD_DARK), -0.2, 0.42, 0.1).rotation.z = 0.5; // Köcher am Sattel
  } else if (type === 'ram') {
    // Fahrgestell mit Rädern, Schutzdach in Teamfarbe und Rammbalken mit Eisenkopf.
    put(g, box(0.5, 0.06, 0.26), mat(WOOD), 0, 0.12, 0);
    for (const x of [-0.17, 0.17]) for (const z of [-0.15, 0.15]) {
      put(g, cyl(0.075, 0.075, 0.04, 8), mat(0x4a4038), x, 0.075, z).rotation.x = Math.PI / 2;
    }
    for (const x of [-0.2, 0.2]) for (const z of [-0.11, 0.11]) put(g, box(0.035, 0.26, 0.035), mat(WOOD_DARK), x, 0.28, z);
    const roof = put(g, box(0.52, 0.03, 0.2), teamMat(), 0, 0.43, -0.06);
    roof.rotation.x = 0.45;
    const roof2 = put(g, box(0.52, 0.03, 0.2), teamMat(), 0, 0.43, 0.06);
    roof2.rotation.x = -0.45;
    put(g, cyl(0.045, 0.045, 0.62, 7), mat(WOOD_DARK), 0.06, 0.25, 0).rotation.z = Math.PI / 2;
    put(g, cone(0.065, 0.1, 6), mat(IRON), 0.42, 0.25, 0).rotation.z = -Math.PI / 2;
  } else if (type === 'cart') {
    // Karren mit zwei Rädern, Fässern und Plane, davor der Händler.
    put(g, box(0.34, 0.05, 0.24), mat(WOOD), -0.05, 0.16, 0);
    for (const z of [-0.14, 0.14]) put(g, cyl(0.1, 0.1, 0.03, 10), mat(WOOD_DARK), -0.05, 0.1, z).rotation.x = Math.PI / 2;
    for (const [x, z] of [[-0.14, -0.06], [-0.14, 0.06]]) put(g, cyl(0.05, 0.05, 0.11, 8), mat(0x8b5a2b), x, 0.24, z);
    put(g, box(0.12, 0.1, 0.18), teamMat(), 0.05, 0.24, 0); // Ballen in Teamfarbe
    put(g, box(0.22, 0.015, 0.025), mat(WOOD_DARK), 0.22, 0.17, -0.08);
    put(g, box(0.22, 0.015, 0.025), mat(WOOD_DARK), 0.22, 0.17, 0.08);
    const pp = person({ scale: 0.8, armR: 0.4 });
    pp.p.position.x = 0.3;
    put(pp.p, cone(0.12, 0.08, 6), mat(0x6b4a2b), 0, pp.headY + 0.05, 0); // Hut
  } else if (type === 'giant') {
    const pp = person({ scale: 2.0, armR: 1.1 });
    // Keule nach vorn-oben, Griff in der Hand.
    const club = put(pp.right, cyl(0.045, 0.022, 0.3, 6), mat(0x6b4a2b), 0.1, 0.1, 0);
    club.rotation.z = -0.8;
  } else if (type === 'boat') {
    const top = hull(0.42, 0.2, 0.1, WOOD);
    mast(0, top, 0.42, 0.22, 0.26);
    if (passenger) rider(top, -0.12);
  } else if (type === 'ship') {
    const top = hull(0.56, 0.26, 0.13, 0x6b4a2b);
    put(g, box(0.14, 0.1, 0.2), mat(WOOD), -0.2, top + 0.05, 0);
    mast(0.05, top, 0.55, 0.26, 0.32);
    mast(-0.12, top, 0.42, 0.2, 0.22);
  } else if (type === 'battleship') {
    const top = hull(0.66, 0.26, 0.14, 0x4a555e);
    put(g, box(0.5, 0.06, 0.2), mat(0x5c6670), -0.02, top + 0.03, 0);
    put(g, cyl(0.09, 0.1, 0.1, 6), mat(0x6b7580), 0.12, top + 0.11, 0);
    for (const z of [-0.04, 0.04]) {
      put(g, cyl(0.022, 0.022, 0.26, 6), mat(0x333b42), 0.27, top + 0.13, z).rotation.z = -Math.PI / 2;
    }
    put(g, box(0.16, 0.16, 0.14), mat(0x5c6670), -0.16, top + 0.14, 0);
    const pole = new THREE.Group();
    pole.position.set(-0.16, top + 0.22, 0);
    g.add(pole);
    put(pole, cyl(0.012, 0.012, 0.3, 5), mat(0x333b42), 0, 0.15, 0);
    put(pole, box(0.12, 0.08, 0.02), teamMat(), 0.06, 0.25, 0);
    masts.push(pole);
  } else if (type === 'spy') {
    const pp = person({ torso: mat(0x27272a), armR: 2.2 });
    put(pp.p, cone(0.12, 0.2, 7), mat(0x27272a), 0, pp.headY + 0.06, -0.01);
    put(pp.p, box(0.2, 0.06, 0.2), teamMat(), 0, 0.36, 0); // Schal in Teamfarbe
    // Fernrohr vor dem Auge, von der rechten Hand gehalten.
    put(pp.p, cyl(0.022, 0.03, 0.2, 6), mat(0xc8a64a), 0.15, pp.headY + 0.01, 0.06).rotation.z = -Math.PI / 2;
  } else if (type === 'settler') {
    const pp = person();
    put(pp.p, cyl(0.15, 0.15, 0.025, 8), mat(0xc9a25a), 0, pp.headY + 0.07, 0);
    put(pp.p, cyl(0.07, 0.08, 0.07, 8), mat(0xc9a25a), 0, pp.headY + 0.11, 0);
    put(pp.p, box(0.12, 0.2, 0.16), mat(WOOD), -0.15, 0.31, 0);
    put(pp.p, cyl(0.045, 0.045, 0.2, 6), mat(0xd8cfb8), -0.15, 0.44, 0).rotation.x = Math.PI / 2;
    put(pp.right, box(0.02, 0.6, 0.02), mat(WOOD_DARK), 0, 0.12, 0);
    put(pp.right, box(0.12, 0.08, 0.015), teamMat(), 0.07, 0.38, 0);
  } else if (type === 'ranger') {
    // Kapuzenmantel in Waldgrün, Kurzbogen auf dem Rücken, Speer in der Hand.
    const pp = person({ armR: 0.5, torso: mat(0x3f5f2e) });
    put(pp.p, cone(0.11, 0.17, 6), mat(0x3f5f2e), 0, pp.headY + 0.06, -0.01); // Kapuze
    put(pp.p, box(0.12, 0.08, 0.2), teamMat(), 0.01, 0.38, 0); // Schulterband in Teamfarbe
    spear(pp.right, 0.5);
    const r = 0.13;
    const bow = put(pp.p, geo('bowArcR', () => new THREE.TorusGeometry(r, 0.012, 4, 10, Math.PI)), mat(WOOD), -0.13, 0.32, 0);
    bow.rotation.y = Math.PI / 2;
  } else if (type === 'bannerman') {
    // Hohe Stange mit großem Banner in Teamfarbe, sichtbar über der Gruppe.
    const pp = person({ armR: 0.15 });
    helmet(pp, 0x9ca3af, 0.12);
    put(pp.p, box(0.13, 0.15, 0.19), teamMat(), 0.01, 0.27, 0); // Wappenrock
    put(pp.right, box(0.025, 0.95, 0.025), mat(WOOD_DARK), 0, 0.38, 0);
    put(pp.right, box(0.02, 0.26, 0.3), teamMat(), 0, 0.7, 0.16);
    put(pp.right, cone(0.03, 0.08, 4), mat(0xe0b84d), 0, 0.89, 0);
  } else if (type === 'fireship') {
    // Kleiner, dunkler Kahn mit Reisigbündeln und Flammen an Deck.
    const top = hull(0.46, 0.22, 0.1, 0x3b2a1c);
    mast(-0.06, top, 0.38, 0.18, 0.2);
    for (const [x, z] of [[0.1, -0.05], [0.12, 0.06], [-0.18, 0]]) {
      put(g, cyl(0.04, 0.05, 0.08, 6), mat(0x8a6a44), x, top + 0.04, z);
    }
    for (const [x, z, h] of [[0.1, -0.05, 0.12], [0.12, 0.06, 0.09], [-0.18, 0, 0.1]]) {
      const f = new THREE.Mesh(cone(0.035, h, 5), flameMat);
      f.position.set(x, top + 0.08 + h / 2, z);
      g.add(f);
    }
  } else if (hasAbility(type, 'air')) {
    airBody(type, g, put, teamMat);
    if (passenger) rider(AIR_Y + 0.1, 0);
  } else {
    // Rückfallmodell, damit eine Einheit ohne eigenes Modell nie unsichtbar ist.
    person();
  }

  g.userData.teamMats = teamMats;
  g.userData.masts = masts;
  return g;
}


// Luft-Einheiten: schweben über dem Feld, Schatten am Boden. Weidenkorb oder
// Holzgondel an Seilen, Hülle in Stammesfarbe (Brandballon dunkel mit Band).
export const AIR_Y = 0.62;
function airBody(type, g, put, teamMat) {
  const shadow = new THREE.Mesh(geo('airShadow', () => new THREE.CircleGeometry(0.26, 16).rotateX(-Math.PI / 2)), airShadowMat);
  shadow.position.y = 0.015;
  shadow.castShadow = false;
  g.add(shadow);
  const wicker = mat(0xa0743f), rope = mat(0x5c4a32);
  const ropes = (x0, z0, y0, x1, z1, y1) => {
    const len = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
    const r = put(g, box(0.008, len, 0.008), rope, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    r.lookAt(new THREE.Vector3(x1, y1, z1).add(g.position));
    r.rotateX(Math.PI / 2);
  };
  if (type === 'airship') {
    // Längliche Hülle aus vernähten Häuten, Rippen, Leitwerk, Gondel mit Armbrüsten.
    const env = put(g, geo('asEnv', () => new THREE.SphereGeometry(0.25, 14, 10)), teamMat(), 0, AIR_Y + 0.55, 0);
    env.scale.set(2.2, 0.9, 0.9);
    for (const x of [-0.3, -0.1, 0.1, 0.3]) {
      const rib = put(g, geo('asRib', () => new THREE.TorusGeometry(0.21, 0.012, 4, 14)), mat(0x6b4a2b), x, AIR_Y + 0.55, 0);
      rib.rotation.y = Math.PI / 2;
      rib.scale.setScalar(1 - Math.abs(x) * 0.9);
    }
    put(g, box(0.14, 0.14, 0.02), mat(0x6b4a2b), -0.56, AIR_Y + 0.6, 0);
    put(g, box(0.14, 0.02, 0.16), mat(0x6b4a2b), -0.54, AIR_Y + 0.55, 0);
    put(g, box(0.44, 0.08, 0.14), mat(WOOD), 0, AIR_Y + 0.12, 0);
    put(g, box(0.44, 0.03, 0.16), mat(WOOD_DARK), 0, AIR_Y + 0.17, 0);
    for (const z of [-0.09, 0.09]) {
      put(g, box(0.16, 0.025, 0.025), mat(WOOD_DARK), 0.16, AIR_Y + 0.19, z);
      put(g, box(0.02, 0.025, 0.12), mat(STEEL), 0.22, AIR_Y + 0.19, z);
    }
    for (const x of [-0.18, 0.18]) for (const z of [-0.06, 0.06]) ropes(x, z, AIR_Y + 0.17, x * 1.2, z * 2, AIR_Y + 0.4);
    return;
  }
  const big = type === 'cargoballoon';
  const fire = type === 'fireballoon';
  const R = big ? 0.3 : 0.26;
  const envMat = fire ? mat(0x3f3f46) : teamMat();
  const env = put(g, geo('blEnv' + R, () => new THREE.SphereGeometry(R, 14, 12)), envMat, 0, AIR_Y + 0.5, 0);
  env.scale.set(1, 1.15, 1);
  // Unterer Hals der Hülle.
  put(g, cone(R * 0.55, 0.16, 10), envMat, 0, AIR_Y + 0.5 - R * 1.1, 0).rotation.x = Math.PI;
  if (fire) {
    const band = put(g, geo('blBand', () => new THREE.TorusGeometry(0.265, 0.03, 6, 18)), teamMat(), 0, AIR_Y + 0.5, 0);
    band.rotation.x = Math.PI / 2;
  } else {
    // Nähte (Bahnen) als dunkle Ringe.
    for (const a of [0, Math.PI / 3, (2 * Math.PI) / 3]) {
      const seam = put(g, geo('blSeam' + R, () => new THREE.TorusGeometry(R * 1.01, 0.006, 3, 20)), mat(0x27272a), 0, AIR_Y + 0.5, 0);
      seam.rotation.y = a;
      seam.scale.y = 1.15;
    }
  }
  const bw = big ? 0.2 : 0.15;
  put(g, box(bw, 0.11, bw), wicker, 0, AIR_Y + 0.06, 0);
  for (const x of [-bw / 2, bw / 2]) for (const z of [-bw / 2, bw / 2]) ropes(x, z, AIR_Y + 0.11, x * 1.6, z * 1.6, AIR_Y + 0.5 - R * 0.8);
  // Brennerflamme.
  const flame = put(g, cone(0.035, 0.09, 6), burnerMat, 0, AIR_Y + 0.27, 0);
  flame.castShadow = false;
  if (big) put(g, box(0.12, 0.08, 0.1), mat(WOOD_DARK), 0, AIR_Y + 0.15, 0); // Frachtkiste
  if (fire) {
    for (const [x, z] of [[0.1, 0.06], [-0.1, -0.06], [0.06, -0.1]]) {
      put(g, ico(0.035), mat(0xb45309), x, AIR_Y - 0.02, z);
      ropes(x, z, AIR_Y + 0.01, x * 0.7, z * 0.7, AIR_Y + 0.06);
    }
  }
}
