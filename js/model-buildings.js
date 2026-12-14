// @ts-check
// Gebäude- und Stadtmodelle (aus render.js ausgelagert, unverändert).

import * as THREE from 'three';
import { MONUMENTS } from './config.js';
import { geo, mat, flameMat, WOOD, WOOD_DARK, box, cyl, cone, ico } from './model-kit.js';

export function buildingNode(type) {
  const g = new THREE.Group();
  if (type === 'airfield') {
    // Ballonplatz: runde Startfläche aus Steinplatten, Ankermast mit Windfahne, Hütte.
    const pad = new THREE.Mesh(geo('afPad', () => new THREE.CylinderGeometry(0.34, 0.36, 0.03, 16)), mat(0xc8c2b4));
    pad.position.y = 0.015;
    pad.receiveShadow = true;
    g.add(pad);
    const ring = new THREE.Mesh(geo('afRing', () => new THREE.TorusGeometry(0.27, 0.015, 4, 24)), mat(0x8a8f98));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.035;
    g.add(ring);
    const pole = new THREE.Mesh(geo('afPole', () => new THREE.CylinderGeometry(0.018, 0.024, 0.5, 6)), mat(0x6b4a2b));
    pole.position.set(0.3, 0.25, -0.12);
    g.add(pole);
    const flag = new THREE.Mesh(geo('afFlag', () => new THREE.ConeGeometry(0.04, 0.16, 4)), mat(0xf59e0b));
    flag.rotation.z = -Math.PI / 2;
    flag.position.set(0.38, 0.46, -0.12);
    g.add(flag);
    const hut = new THREE.Mesh(geo('afHut', () => new THREE.BoxGeometry(0.14, 0.1, 0.12)), mat(0x8a5a33));
    hut.position.set(-0.3, 0.05, 0.14);
    g.add(hut);
    const roof = new THREE.Mesh(geo('afRoof', () => new THREE.ConeGeometry(0.11, 0.07, 4)), mat(0x9c6b3a));
    roof.rotation.y = Math.PI / 4;
    roof.position.set(-0.3, 0.135, 0.14);
    g.add(roof);
  } else if (type === 'mill') {
    // Windmühle: gemauerter Turm, Kegeldach, vier Flügel.
    const tower = new THREE.Mesh(geo('mlTower', () => new THREE.CylinderGeometry(0.1, 0.14, 0.34, 8)), mat(0xe7e2d6));
    tower.position.y = 0.17;
    g.add(tower);
    const roof = new THREE.Mesh(geo('mlRoof', () => new THREE.ConeGeometry(0.13, 0.12, 8)), mat(0x9c6b3a));
    roof.position.y = 0.4;
    g.add(roof);
    const hub = new THREE.Group();
    hub.position.set(0, 0.32, 0.13);
    hub.rotation.z = 0.4;
    g.add(hub);
    for (let k = 0; k < 4; k++) {
      const arm = new THREE.Mesh(geo('mlSail', () => new THREE.BoxGeometry(0.05, 0.26, 0.01).translate(0, 0.14, 0)), mat(0xf5f0e6));
      arm.rotation.z = k * Math.PI / 2;
      hub.add(arm);
    }
    const door = new THREE.Mesh(geo('mlDoor', () => new THREE.BoxGeometry(0.05, 0.08, 0.01)), mat(WOOD_DARK));
    door.position.set(0, 0.04, 0.135);
    g.add(door);
  } else if (type === 'forge') {
    // Schmelzhütte: Steinofen mit glühender Öffnung, Schornstein, Amboss.
    const base = new THREE.Mesh(geo('fgBase', () => new THREE.BoxGeometry(0.28, 0.14, 0.22)), mat(0x78716c));
    base.position.y = 0.07;
    g.add(base);
    const roof = new THREE.Mesh(geo('fgRoof', () => new THREE.BoxGeometry(0.3, 0.04, 0.24)), mat(0x57534e));
    roof.position.y = 0.16;
    g.add(roof);
    const chim = new THREE.Mesh(geo('fgChim', () => new THREE.CylinderGeometry(0.035, 0.045, 0.24, 6)), mat(0x57534e));
    chim.position.set(-0.08, 0.28, -0.05);
    g.add(chim);
    const glow = new THREE.Mesh(geo('fgGlow', () => new THREE.BoxGeometry(0.08, 0.06, 0.01)), flameMat);
    glow.position.set(0.04, 0.06, 0.111);
    g.add(glow);
    const anvil = new THREE.Mesh(geo('fgAnvil', () => new THREE.BoxGeometry(0.08, 0.05, 0.04)), mat(0x3f3f46));
    anvil.position.set(0.12, 0.025, 0.16);
    g.add(anvil);
  } else if (type === 'market') {
    // Markt: drei Stände mit gestreiften Planen und Kisten.
    const cols = [0xdc2626, 0xf59e0b, 0x2563eb];
    [[-0.14, -0.06], [0.12, -0.1], [0, 0.12]].forEach(([x, z], i) => {
      const table = new THREE.Mesh(geo('mkTable', () => new THREE.BoxGeometry(0.14, 0.05, 0.09)), mat(WOOD));
      table.position.set(x, 0.08, z);
      g.add(table);
      for (const dx of [-0.06, 0.06]) {
        const post = new THREE.Mesh(geo('mkPost', () => new THREE.BoxGeometry(0.012, 0.18, 0.012)), mat(WOOD_DARK));
        post.position.set(x + dx, 0.09, z - 0.04);
        g.add(post);
      }
      const awning = new THREE.Mesh(geo('mkAwn', () => new THREE.BoxGeometry(0.16, 0.012, 0.12)), mat(cols[i]));
      awning.position.set(x, 0.185, z);
      awning.rotation.x = 0.25;
      g.add(awning);
      const goods = new THREE.Mesh(geo('mkGood', () => new THREE.BoxGeometry(0.04, 0.03, 0.04)), mat(i === 1 ? 0x65a30d : 0xd97706));
      goods.position.set(x - 0.03, 0.12, z);
      g.add(goods);
    });
  } else if (type === 'fort') {
    // Burg: Steinmauer mit Zinnen, vier Ecktürme, Bergfried.
    const stone = mat(0xa8a29e), dark = mat(0x78716c);
    for (const [x, z, w, d] of [[0, -0.2, 0.44, 0.06], [0, 0.2, 0.44, 0.06], [-0.2, 0, 0.06, 0.44], [0.2, 0, 0.06, 0.44]]) {
      const wall = new THREE.Mesh(geo(`ftWall${w}`, () => new THREE.BoxGeometry(w, 0.14, d)), stone);
      wall.position.set(x, 0.07, z);
      g.add(wall);
    }
    for (const x of [-0.2, 0.2]) for (const z of [-0.2, 0.2]) {
      const tw = new THREE.Mesh(geo('ftTower', () => new THREE.CylinderGeometry(0.06, 0.07, 0.22, 8)), stone);
      tw.position.set(x, 0.11, z);
      g.add(tw);
      const cap = new THREE.Mesh(geo('ftCap', () => new THREE.ConeGeometry(0.075, 0.08, 8)), dark);
      cap.position.set(x, 0.26, z);
      g.add(cap);
    }
    const keep = new THREE.Mesh(geo('ftKeep', () => new THREE.BoxGeometry(0.14, 0.26, 0.14)), stone);
    keep.position.y = 0.13;
    g.add(keep);
    const gate = new THREE.Mesh(geo('ftGate', () => new THREE.BoxGeometry(0.08, 0.09, 0.01)), mat(WOOD_DARK));
    gate.position.set(0, 0.045, 0.231);
    g.add(gate);
  } else if (type === 'monastery') {
    // Kloster: Kirchenschiff, Glockenturm, Kreuzgangmauer.
    const nave = new THREE.Mesh(geo('moNave', () => new THREE.BoxGeometry(0.3, 0.14, 0.14)), mat(0xf1ece1));
    nave.position.set(0, 0.07, -0.04);
    g.add(nave);
    const roof = new THREE.Mesh(geo('moRoof', () => new THREE.CylinderGeometry(0.0, 0.1, 0.3, 4, 1).rotateZ(Math.PI / 2).rotateX(Math.PI / 4)), mat(0x9c4a3a));
    roof.position.set(0, 0.17, -0.04);
    roof.scale.set(1, 0.7, 1);
    g.add(roof);
    const bell = new THREE.Mesh(geo('moBell', () => new THREE.BoxGeometry(0.08, 0.3, 0.08)), mat(0xe7e2d6));
    bell.position.set(0.17, 0.15, -0.04);
    g.add(bell);
    const spire = new THREE.Mesh(geo('moSpire', () => new THREE.ConeGeometry(0.06, 0.12, 4)), mat(0x9c4a3a));
    spire.rotation.y = Math.PI / 4;
    spire.position.set(0.17, 0.36, -0.04);
    g.add(spire);
    const wall = new THREE.Mesh(geo('moWall', () => new THREE.BoxGeometry(0.32, 0.06, 0.02)), mat(0xd6cfc0));
    wall.position.set(0, 0.03, 0.14);
    g.add(wall);
  } else if (type === 'watchtower') {
    // Wachturm: Steinsockel, hoher Holzturm, Plattform mit Zinnen und Wimpel.
    const stone = mat(0x9a948a), wood = mat(WOOD), dark = mat(WOOD_DARK);
    const base = new THREE.Mesh(geo('wtBase', () => new THREE.CylinderGeometry(0.11, 0.13, 0.08, 6)), stone);
    base.position.y = 0.04;
    g.add(base);
    for (const [x, z] of [[-0.06, -0.06], [0.06, -0.06], [-0.06, 0.06], [0.06, 0.06]]) {
      const leg = new THREE.Mesh(geo('wtLeg', () => new THREE.BoxGeometry(0.025, 0.36, 0.025)), dark);
      leg.position.set(x, 0.26, z);
      g.add(leg);
    }
    const deck = new THREE.Mesh(geo('wtDeck', () => new THREE.BoxGeometry(0.2, 0.03, 0.2)), wood);
    deck.position.y = 0.45;
    g.add(deck);
    for (const [x, z] of [[-0.085, 0], [0.085, 0], [0, -0.085], [0, 0.085]]) {
      const rail = new THREE.Mesh(geo('wtRail', () => new THREE.BoxGeometry(0.04, 0.05, 0.04)), wood);
      rail.position.set(x, 0.49, z);
      g.add(rail);
    }
    const roof = new THREE.Mesh(geo('wtRoof', () => new THREE.ConeGeometry(0.15, 0.12, 4)), mat(0x9c4a3a));
    roof.rotation.y = Math.PI / 4;
    roof.position.y = 0.6;
    g.add(roof);
    const flag = new THREE.Mesh(geo('wtFlag', () => new THREE.BoxGeometry(0.08, 0.05, 0.005)), mat(0xb91c1c));
    flag.position.set(0.04, 0.7, 0);
    g.add(flag);
  } else if (type === 'fishhut') {
    // Fischerhütte auf Pfählen über dem Wasser, Steg und Netz.
    const dark = mat(WOOD_DARK), wood = mat(WOOD);
    for (const [x, z] of [[-0.1, -0.08], [0.1, -0.08], [-0.1, 0.08], [0.1, 0.08]]) {
      const pile = new THREE.Mesh(geo('fhPile', () => new THREE.CylinderGeometry(0.015, 0.015, 0.16, 5)), dark);
      pile.position.set(x, 0.05, z);
      g.add(pile);
    }
    const floor = new THREE.Mesh(geo('fhFloor', () => new THREE.BoxGeometry(0.26, 0.025, 0.22)), wood);
    floor.position.y = 0.13;
    g.add(floor);
    const hut = new THREE.Mesh(geo('fhHut', () => new THREE.BoxGeometry(0.16, 0.1, 0.14)), mat(0x8b6a45));
    hut.position.set(-0.02, 0.19, 0);
    g.add(hut);
    const roof = new THREE.Mesh(geo('fhRoof', () => new THREE.CylinderGeometry(0.0, 0.12, 0.2, 4, 1).rotateZ(Math.PI / 2).rotateX(Math.PI / 4)), mat(0xc9a86a));
    roof.position.set(-0.02, 0.27, 0);
    roof.scale.set(1, 0.6, 1);
    g.add(roof);
    const pier = new THREE.Mesh(geo('fhPier', () => new THREE.BoxGeometry(0.18, 0.02, 0.06)), wood);
    pier.position.set(0.2, 0.13, 0.05);
    g.add(pier);
    const net = new THREE.Mesh(geo('fhNet', () => new THREE.BoxGeometry(0.003, 0.09, 0.12)), mat(0xd6d3c4));
    net.position.set(0.1, 0.19, -0.06);
    g.add(net);
  } else if (type === 'sawmill') {
    const base = new THREE.Mesh(geo('swBase', () => new THREE.BoxGeometry(0.3, 0.1, 0.22)), mat(0x6b4a2b));
    base.position.y = 0.05;
    g.add(base);
    const roof = new THREE.Mesh(geo('swRoof', () => new THREE.BoxGeometry(0.34, 0.05, 0.26)), mat(0x8a5a33));
    roof.position.y = 0.15;
    g.add(roof);
    const saw = new THREE.Mesh(geo('swBlade', () => new THREE.CylinderGeometry(0.08, 0.08, 0.02, 10)), mat(0xd9dee5));
    saw.rotation.z = Math.PI / 2;
    saw.position.set(0.2, 0.12, 0);
    g.add(saw);
  } else if (type === 'mine') {
    // Stolleneingang mit Holzrahmen, Schienen und einer Lore voll Erz – hebt sich vom grauen Fels ab.
    const timber = mat(WOOD), dark = mat(0x1c1917);
    const hole = new THREE.Mesh(geo('mHole2', () => new THREE.BoxGeometry(0.16, 0.16, 0.04)), dark);
    hole.position.set(0, 0.08, -0.06);
    g.add(hole);
    for (const x of [-0.1, 0.1]) {
      const post = new THREE.Mesh(geo('mPost', () => new THREE.BoxGeometry(0.04, 0.2, 0.04)), timber);
      post.position.set(x, 0.1, -0.04);
      g.add(post);
    }
    const beam = new THREE.Mesh(geo('mBeam', () => new THREE.BoxGeometry(0.26, 0.045, 0.05)), timber);
    beam.position.set(0, 0.215, -0.04);
    g.add(beam);
    for (const x of [-0.04, 0.04]) {
      const rail = new THREE.Mesh(geo('mRail', () => new THREE.BoxGeometry(0.015, 0.012, 0.24)), mat(0x52525b));
      rail.position.set(x, 0.006, 0.08);
      g.add(rail);
    }
    const cart = new THREE.Mesh(geo('mCart', () => new THREE.BoxGeometry(0.12, 0.07, 0.09)), mat(WOOD_DARK));
    cart.position.set(0, 0.05, 0.12);
    g.add(cart);
    for (const [x, z] of [[-0.03, 0.11], [0.03, 0.13], [0, 0.12]]) {
      const ore = new THREE.Mesh(geo('mOre2', () => new THREE.OctahedronGeometry(0.035, 0)), mat(0xd9a13b));
      ore.position.set(x, 0.1, z);
      g.add(ore);
    }
  } else if (type === 'temple') {
    const base = new THREE.Mesh(geo('tpBase', () => new THREE.BoxGeometry(0.2, 0.16, 0.2)), mat(0xf1ece1));
    base.position.y = 0.08;
    g.add(base);
    const colGeo = () => new THREE.CylinderGeometry(0.012, 0.012, 0.14, 5);
    for (const [cx, cz] of [[-0.09, -0.09], [0.09, -0.09], [-0.09, 0.09], [0.09, 0.09]]) {
      const col = new THREE.Mesh(geo('tpCol', colGeo), mat(0xe6ddc8));
      col.position.set(cx, 0.08, cz);
      g.add(col);
    }
    const dome = new THREE.Mesh(geo('tpDome', () => new THREE.SphereGeometry(0.09, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2)), mat(0xe0b84d));
    dome.position.y = 0.24;
    g.add(dome);
    const tip = new THREE.Mesh(geo('tpTip', () => new THREE.ConeGeometry(0.02, 0.07, 5)), mat(0xc8a64a));
    tip.position.y = 0.32;
    g.add(tip);
  } else if (MONUMENTS[type]) {
    // Monument: gestufter Sockel, Säule und ein Wahrzeichen in eigener Farbe.
    const stone = mat(0xe7e2d6), accent = mat(MONUMENTS[type].color);
    const s1 = new THREE.Mesh(geo('mnStep1', () => new THREE.CylinderGeometry(0.3, 0.33, 0.06, 6)), stone);
    s1.position.y = 0.03;
    const s2 = new THREE.Mesh(geo('mnStep2', () => new THREE.CylinderGeometry(0.22, 0.25, 0.06, 6)), stone);
    s2.position.y = 0.09;
    const col = new THREE.Mesh(geo('mnCol', () => new THREE.CylinderGeometry(0.07, 0.09, 0.42, 6)), stone);
    col.position.y = 0.33;
    const cap = new THREE.Mesh(geo('mnCap', () => new THREE.BoxGeometry(0.2, 0.04, 0.2)), accent);
    cap.position.y = 0.56;
    g.add(s1, s2, col, cap);
    const emblems = {
      m_wisdom: () => new THREE.SphereGeometry(0.09, 10, 8),
      m_valor: () => new THREE.ConeGeometry(0.07, 0.24, 4),
      m_eye: () => new THREE.TorusGeometry(0.08, 0.03, 6, 14),
      m_treasury: () => new THREE.BoxGeometry(0.15, 0.11, 0.11),
      m_park: () => new THREE.IcosahedronGeometry(0.11, 0),
      m_palace: () => new THREE.SphereGeometry(0.1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2)
    };
    const em = new THREE.Mesh(geo('mnEm' + type, emblems[type]), accent);
    em.position.y = type === 'm_palace' ? 0.58 : 0.67;
    g.add(em);
  }
  for (const m of g.children) m.castShadow = true;
  return g;
}


// --- Stadtmodelle -------------------------------------------------------------
// `city` ist eine Ansicht (siehe cityView): owner, pop, wall, park, workshop,
// isCapital. Jede Stufe (Bevölkerung 1–5) hat eigene Gebäude; Dächer und
// Fahnen tragen die Teamfarbe.

export function buildCity(city, color, look = null) {
  const g = new THREE.Group();
  const team = city.owner ? mat(color) : mat(0x8f939c);
  const stone = mat(0xd6d3cb), stoneDark = mat(0x9ca3af), plaster = mat(0xe8e2d2);
  const wood = mat(WOOD), woodDark = mat(WOOD_DARK), gold = mat(0xeab308);
  const put = (geometry, material, x, y, z, ry = 0) => {
    const m = new THREE.Mesh(geometry, material);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
    return m;
  };
  const ring = (n, rad, offset = 0) => Array.from({ length: n }, (_, i) => {
    const a = offset + (i / n) * Math.PI * 2;
    return [Math.cos(a) * rad, Math.sin(a) * rad, -a];
  });

  // Sockel: Stadtplatz in Teamfarbe mit hellem Pflaster.
  put(cyl(0.62, 0.66, 0.1, 6), city.owner ? mat(color) : mat(0xb9bdc6), 0, 0.05, 0);
  put(cyl(0.5, 0.52, 0.02, 6), mat(0xcfc8b6), 0, 0.11, 0);
  const Y = 0.12;

  const hut = (x, z, ry) => {
    put(box(0.14, 0.1, 0.14), wood, x, Y + 0.05, z, ry);
    put(cone(0.13, 0.12, 4), mat(0xb08d57), x, Y + 0.16, z, ry + Math.PI / 4);
  };
  const house = (x, z, ry, tall = false) => {
    const h = tall ? 0.24 : 0.14;
    put(box(0.16, h, 0.15), plaster, x, Y + h / 2, z, ry);
    put(cone(0.14, 0.11, 4), team, x, Y + h + 0.055, z, ry + Math.PI / 4);
    if (tall) put(box(0.165, 0.02, 0.155), woodDark, x, Y + h / 2, z, ry); // Fachwerk-Balken
  };
  const tower = (x, z, h, r = 0.1) => {
    put(cyl(r, r * 1.15, h, 8), stone, x, Y + h / 2, z);
    put(cone(r * 1.35, h * 0.4, 8), team, x, Y + h + h * 0.2, z);
    return Y + h + h * 0.4;
  };
  const flag = (x, z, top, big = false) => {
    if (!city.owner) return;
    put(cyl(0.012, 0.012, 0.3, 5), mat(0x52525b), x, top + 0.15, z);
    const w = big ? 0.2 : 0.15, h = big ? 0.12 : 0.09;
    const style = look ? look.banner : 'standard';
    if (style === 'pennant') {
      // Wimpel: spitzes Dreieck.
      const pen = put(cone(h / 2, w * 1.2, 3), team, x + w * 0.6, top + 0.24, z);
      pen.rotation.z = -Math.PI / 2;
      pen.scale.z = 0.15;
    } else if (style === 'swallow') {
      // Schwalbenschwanz: zwei Zipfel.
      put(box(w * 0.6, h, 0.015), team, x + w * 0.3, top + 0.24, z);
      for (const dy of [-h * 0.28, h * 0.28]) put(box(w * 0.45, h * 0.4, 0.015), team, x + w * 0.8, top + 0.24 + dy, z);
    } else {
      if (style === 'gold') put(box(w + 0.03, h + 0.03, 0.01), gold, x + w / 2, top + 0.24, z);
      put(box(w, h, 0.015), team, x + w / 2, top + 0.24, z);
    }
  };
  const crown = top => {
    put(cyl(0.07, 0.07, 0.04, 8), gold, 0, top + 0.03, 0);
    for (const [x, z] of ring(5, 0.06)) put(cone(0.02, 0.06, 4), gold, x, top + 0.08, z);
  };

  const lvl = Math.max(1, Math.min(5, city.pop || 1));
  let top = Y;
  if (lvl === 1) {
    // Kleine Siedlung: zwei Hütten und ein Lagerfeuer.
    hut(-0.18, -0.12, 0.3);
    hut(0.2, 0.08, -0.5);
    put(cone(0.05, 0.1, 5), mat(0xf97316), -0.02, Y + 0.05, 0.22);
    for (const ry of [0, 1.1, 2.2]) put(box(0.12, 0.025, 0.025), woodDark, -0.02, Y + 0.015, 0.22, ry);
    top = Y + 0.22;
    flag(0.2, 0.08, top - 0.02);
  } else if (lvl === 2) {
    // Dorf: Häuser um einen hölzernen Wachturm.
    for (const [x, z, ry] of ring(3, 0.36, 0.5)) house(x, z, ry);
    for (const [x, z] of ring(4, 0.07, Math.PI / 4)) put(box(0.025, 0.36, 0.025), woodDark, x, Y + 0.18, z);
    put(box(0.2, 0.03, 0.2), wood, 0, Y + 0.36, 0);
    put(cone(0.16, 0.12, 4), team, 0, Y + 0.44, 0, Math.PI / 4);
    top = Y + 0.5;
    flag(0, 0, top);
  } else if (lvl === 3) {
    // Kleinstadt: Steinturm, Häuser und ein Marktstand.
    for (const [x, z, ry] of ring(4, 0.37, 0.3)) house(x, z, ry);
    top = tower(0, 0, 0.42, 0.11);
    put(box(0.16, 0.06, 0.1), wood, 0.05, Y + 0.06, 0.26);
    put(box(0.2, 0.02, 0.14), team, 0.05, Y + 0.2, 0.26);
    for (const x of [-0.04, 0.14]) put(box(0.015, 0.14, 0.015), woodDark, x, Y + 0.12, 0.31);
    flag(0, 0, top);
  } else if (lvl === 4) {
    // Stadt: Halle in der Mitte, zweistöckige Häuser, ein Turm.
    put(box(0.32, 0.2, 0.22), plaster, -0.02, Y + 0.1, 0);
    put(cone(0.24, 0.14, 4), team, -0.02, Y + 0.27, 0, Math.PI / 4);
    put(box(0.08, 0.12, 0.01), woodDark, 0.14, Y + 0.06, 0, Math.PI / 2);
    house(-0.34, 0.22, 0.4, true);
    house(0.3, 0.26, -0.3, true);
    house(-0.3, -0.26, 0.9);
    house(0.06, -0.38, 0.1);
    top = tower(0.34, -0.18, 0.5, 0.09);
    flag(0.34, -0.18, top);
  } else {
    // Metropole: Burgfried mit Zinnen, Ecktürme, viele Häuser.
    put(box(0.3, 0.38, 0.3), stone, 0, Y + 0.19, 0);
    for (const [x, z] of [[-0.12, -0.12], [0.12, -0.12], [-0.12, 0.12], [0.12, 0.12]]) {
      put(box(0.07, 0.07, 0.07), stoneDark, x, Y + 0.415, z);
    }
    put(box(0.02, 0.16, 0.1), team, 0.16, Y + 0.22, 0); // Banner an der Front
    top = Y + 0.45;
    for (const [x, z] of [[-0.36, -0.2], [0.36, 0.2]]) tower(x, z, 0.52, 0.085);
    for (const [x, z, ry] of ring(4, 0.42, Math.PI / 4)) house(x * 0.95, z * 0.95, ry, true);
    flag(0, 0, top, true);
  }
  if (city.isCapital && city.owner) crown(top + (lvl === 1 ? 0.0 : 0.02));

  // Stadtschmuck (Kosmetik) vorn am Stadtplatz der Hauptstadt.
  const decor = city.isCapital && look ? look.decor : 'none';
  if (decor === 'fountain') {
    put(cyl(0.09, 0.1, 0.05, 10), stone, 0, Y + 0.025, 0.46);
    put(cyl(0.075, 0.075, 0.01, 10), mat(0x60a5fa), 0, Y + 0.05, 0.46);
    put(cyl(0.015, 0.02, 0.1, 6), stone, 0, Y + 0.08, 0.46);
  } else if (decor === 'statue') {
    put(box(0.08, 0.08, 0.08), stone, 0, Y + 0.04, 0.46);
    put(cyl(0.025, 0.03, 0.1, 6), gold, 0, Y + 0.13, 0.46);
    put(ico(0.03), gold, 0, Y + 0.2, 0.46);
  } else if (decor === 'garden') {
    for (const [x, z] of [[-0.12, 0.46], [0.12, 0.46], [0, 0.5]]) {
      put(ico(0.05), mat(0x3e9140), x, Y + 0.05, z);
      put(ico(0.02), mat(0xf472b6), x + 0.02, Y + 0.09, z);
    }
  }

  // Belohnungen sichtbar machen.
  if (city.park) {
    for (const [x, z] of [[-0.45, 0.05], [-0.4, 0.2]]) {
      put(cyl(0.015, 0.02, 0.08, 5), woodDark, x, Y + 0.04, z);
      put(ico(0.07), mat(0x3e9140), x, Y + 0.12, z);
    }
  }
  if (city.workshop) {
    put(box(0.14, 0.12, 0.12), stoneDark, 0.42, Y + 0.06, -0.02);
    put(box(0.04, 0.16, 0.04), mat(0x52525b), 0.46, Y + 0.16, 0.02);
    put(ico(0.035), mat(0xd4d4d8), 0.47, Y + 0.28, 0.03);
  }
  // Stadtmauer (Belohnung): Steinring mit Zinnen am Rand.
  if (city.wall) {
    for (const [x, z, ry] of ring(6, 0.58, Math.PI / 6)) {
      put(box(0.34, 0.14, 0.07), stoneDark, x, Y + 0.07, z, ry + Math.PI / 2);
      put(box(0.06, 0.05, 0.08), stoneDark, x, Y + 0.165, z, ry + Math.PI / 2);
    }
  }
  return g;
}
