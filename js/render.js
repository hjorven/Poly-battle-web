// @ts-check
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { HEX_SIZE, TERRAIN, COLORS, MAP_W, MAP_H, hasAbility } from './config.js';
import { playerColor, isVisible, visibleKeys, cityView, lighthouseKeys, lighthouseFound, roadAt, onRoadNet, useMap, territory, tileCity } from './rules.js';
import { toWorld, forEachHex, hk, DIRS, hexDistance } from './hex.js';
import { geo, mat, flameMat } from './model-kit.js';
import { unitBody, passengerOf } from './model-units.js';
import { buildingNode, buildCity } from './model-buildings.js';

let colorMap = {};
function ownerColor(owner) {
  return colorMap[owner] ?? COLORS[owner] ?? 0xffffff;
}

const TILE_GAP = 0.94;
const DIE_DUR = 620;

let renderer, scene, camera, controls, raycaster;
let tileMeshes = [];
const tiles = new Map();
const unitNodes = new Map();
const cityNodes = new Map();
let highlightGroup;
let idleGroup;
let selectedMesh = null;
let targetMesh = null;
let tweens = [];
let shadowDirty = true;
let frameNo = 0;
// Zeichnen nach Bedarf (siehe loop): letzte Bewegung, erzwungenes Bild.
let lastActive = 0;
let forceFrame = true;
let idleTick = 0;
let effects = [];
// Spielgefühl: Kamerawackeln (0 = aus), Tempo der Animationen (KI-Züge schneller),
// kurzes Einfrieren beim Treffer (Hitstop).
const SHAKE_KEY = 'pb_shake';
let shakeOn = true;
try {
  const v = localStorage.getItem(SHAKE_KEY);
  const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  shakeOn = v === null ? !calm : v === '1';
} catch (e) { shakeOn = true; }
let trauma = 0;
let timeScale = 1;
let freezeUntil = 0;
let lastTweenStep = 0;
let onPick = null;
let pointerDownAt = null;
let initialized = false;


// Auflösung: auf Handys höchstens 1,5 (spart Akku, kaum sichtbar), sonst 2.
function maxPixelRatio() {
  const phone = document.documentElement.classList.contains('phone');
  const cap = gfx === 'low' ? 1 : gfx === 'medium' ? (phone ? 1.25 : 1.5) : (phone ? 1.5 : 2);
  return Math.min(window.devicePixelRatio || 1, cap);
}

// Grafikstufe (Menü „Einstellungen“): high, medium, low. Gemerkt im Browser.
const GFX_KEY = 'pb_gfx';
let gfx = 'high';
try { const v = localStorage.getItem(GFX_KEY); if (v === 'low' || v === 'medium' || v === 'high') gfx = v; } catch (e) { gfx = 'high'; }
let sunLight = null;

export function getGraphics() {
  return gfx;
}

/** @param {string} level */
export function setGraphics(level) {
  if (level !== 'low' && level !== 'medium' && level !== 'high') return;
  gfx = level;
  try { localStorage.setItem(GFX_KEY, level); } catch (e) { /* egal */ }
  if (sunLight) sunLight.castShadow = gfx !== 'low';
  shadowDirty = true;
  resize();
}


const beamMat = new THREE.MeshBasicMaterial({
  color: 0xffe08a, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, fog: false
});

// Entdeckt, aber gerade außer Sicht: Gelände leicht abgedunkelt.
const dimMats = new Map();
function dimMatFor(t) {
  if (!dimMats.has(t)) {
    dimMats.set(t, new THREE.MeshLambertMaterial({
      color: new THREE.Color(TERRAIN[t].color).multiplyScalar(0.68),
      flatShading: true
    }));
  }
  return dimMats.get(t);
}


export function initRender(canvas, opts = {}) {
  onPick = opts.onPick || null;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  } catch (e) {
    return false;
  }
  initialized = true;
  // Handys entziehen WebGL manchmal den Kontext (App-Wechsel, Speicherdruck).
  // Dann nicht weiterzeichnen und nach der Rückgabe alles neu aufbauen.
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); contextLost = true; });
  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    boardSignature = null;
    if (lastSync) syncBoard(lastSync.state, lastSync.viewer);
  });
  renderer.setPixelRatio(maxPixelRatio());
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // Die Schattenkarte zeichnet jedes Objekt ein zweites Mal. Sonne und Karte
  // stehen still, also nur neu berechnen, wenn sich etwas bewegt (siehe loop).
  renderer.shadowMap.autoUpdate = false;
  shadowDirty = true;

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x8fc9ea);
  scene.fog = new THREE.Fog(0x8fc9ea, 60, 150);

  camera = new THREE.PerspectiveCamera(45, 1, 0.1, 300);
  raycaster = new THREE.Raycaster();

  const hemi = new THREE.HemisphereLight(0xffffff, 0x6e8f5c, 0.85);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff3dd, 1.2);
  sun.position.set(28, 40, 16);
  sun.castShadow = gfx !== 'low';
  sunLight = sun;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -44;
  sun.shadow.camera.right = 44;
  sun.shadow.camera.top = 40;
  sun.shadow.camera.bottom = -40;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 120;
  sun.shadow.bias = -0.0006;
  scene.add(sun);

  const ocean = new THREE.Mesh(
    new THREE.PlaneGeometry(400, 400),
    new THREE.MeshLambertMaterial({ color: 0x2f86c8 })
  );
  ocean.rotation.x = -Math.PI / 2;
  ocean.position.y = -0.3;
  scene.add(ocean);

  highlightGroup = new THREE.Group();
  scene.add(highlightGroup);
  idleGroup = new THREE.Group();
  scene.add(idleGroup);

  const bounds = mapBounds();
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  camera.position.set(cx - 2, 26, cz + 19);
  camera.lookAt(cx, 0, cz);

  controls = new OrbitControls(camera, canvas);
  controls.target.set(cx, 0, cz);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 7;
  controls.maxDistance = 90;
  controls.minPolarAngle = 0.15;
  controls.maxPolarAngle = 1.25;
  controls.mouseButtons = {
    LEFT: THREE.MOUSE.PAN,
    MIDDLE: THREE.MOUSE.DOLLY,
    RIGHT: THREE.MOUSE.ROTATE
  };
  // Zwei Finger: zoomen und drehen (Drehgeste), ein Finger: verschieben.
  controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
  controls.screenSpacePanning = false;

  canvas.addEventListener('pointerdown', e => {
    pointerDownAt = [e.clientX, e.clientY];
  });
  canvas.addEventListener('pointerup', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!pointerDownAt) return;
    const [px, py] = pointerDownAt;
    pointerDownAt = null;
    if (Math.hypot(e.clientX - px, e.clientY - py) > 7) return;
    const key = pick(e.clientX, e.clientY);
    if (onPick && key) onPick(key);
  });

  resize();
  window.addEventListener('resize', resize);
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(resize).observe(canvas.parentElement);
  }

  // Zeichnen nur, wenn man es sieht: Hinter dem Menü, der Anleitung, dem
  // Technologiebaum und der Übersicht ruht das Bild (die Leinwand zeigt das
  // letzte Bild weiter). Ohne Bewegung (Kamera, Animationen, Eingabe) reichen
  // 30 Bilder pro Sekunde für pulsierende Marker und Leuchttürme.
  const covers = ['menu-overlay', 'learn-overlay', 'tech-overlay', 'overview-overlay'].map(id => document.getElementById(id)).filter(Boolean);
  const covered = () => covers.some(e => !e.classList.contains('hidden'));
  controls.addEventListener('change', () => { lastActive = performance.now(); });
  canvas.addEventListener('pointerdown', () => { lastActive = performance.now(); });
  canvas.addEventListener('wheel', () => { lastActive = performance.now(); }, { passive: true });

  let last = performance.now();
  function loop(now) {
    requestAnimationFrame(loop);
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    try { stepTweens(now); stepEffects(now); } catch (e) { reportOnce(e); }
    if (selectedMesh) {
      const s = 1 + Math.sin(now / 220) * 0.06;
      selectedMesh.scale.set(s, 1, s);
    }
    if (targetMesh) {
      const s = 0.82 + Math.sin(now / 140) * 0.1;
      targetMesh.scale.set(s, 1, s);
    }
    // Ein Fehler in Nebenschritten (Minikarte, Nebel, Effekte) darf das Zeichnen
    // des Spielfelds nie stoppen – sonst bleibt nur die Oberfläche auf Weiß.
    for (const step of [() => stepFog(now, dt), () => stepIdleMarkers(now), () => stepLighthouses(dt), () => stepMasts(dt), () => stepBreath(now), () => stepMinimap(now)]) {
      try { step(); } catch (e) { reportOnce(e); }
    }
    controls.update();
    clampTarget();
    // Kamera-Matrizen auch in Bildern ohne Zeichnen aktuell halten (project, pick).
    camera.updateMatrixWorld();
    if (tweens.length || effects.length || shadowDirty || trauma > 0) lastActive = now;
    const idle = now - lastActive > 1500;
    const skip = covered() ? !forceFrame : idle && !forceFrame && (++idleTick & 1);
    // Solange das Bau-Fenster seine eigene 3D-Ansicht zeigt, ruht das Hauptbild.
    if (!contextLost && !cityCam && !skip) {
      forceFrame = false;
      // Schatten: bei Bewegung (Einheiten, Kampf, neuer Stand) jedes Bild,
      // sonst jedes vierte (Windmühlen, Masten und Leuchttürme drehen sich langsam).
      frameNo++;
      renderer.shadowMap.needsUpdate = shadowDirty || tweens.length > 0 || frameNo % 4 === 0;
      shadowDirty = false;
      const shook = applyShake(now, dt);
      renderer.render(scene, camera);
      if (shook) { camera.position.sub(shakeOffset); camera.updateMatrixWorld(); }
    }
  }
  requestAnimationFrame(loop);
  return true;
}

// Ausdehnung der Karte in Weltkoordinaten; zwischengespeichert, weil die
// Kamera sie in jedem Frame braucht (neu berechnet bei neuer Kartengröße).
let boundsCache = null;
function mapBounds() {
  const key = MAP_W + 'x' + MAP_H;
  if (boundsCache && boundsCache.key === key) return boundsCache;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  forEachHex((q, r) => {
    const p = toWorld(q, r);
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
  });
  boundsCache = { key, minX, maxX, minZ, maxZ };
  return boundsCache;
}

function clampTarget() {
  const b = mapBounds();
  controls.target.x = THREE.MathUtils.clamp(controls.target.x, b.minX - 5, b.maxX + 5);
  controls.target.z = THREE.MathUtils.clamp(controls.target.z, b.minZ - 5, b.maxZ + 5);
}

function resize() {
  if (!renderer) return;
  const el = canvasEl();
  const w = el.clientWidth || window.innerWidth;
  const h = el.clientHeight || window.innerHeight;
  const ratio = maxPixelRatio();
  if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  applyViewInset(w, h);
  // setSize leert die Leinwand: auch hinter einem Fenster einmal neu zeichnen.
  forceFrame = true;
  lastActive = performance.now();
}

// Bildmitte nach rechts schieben, wenn links eine Spalte (Tutorial-Box auf dem
// Handy quer) über der Karte liegt: Kamera und Ziel landen dann mittig im
// freien Teil. project() und pick() rechnen mit derselben Matrix.
let viewInset = 0;
function applyViewInset(w, h) {
  if (viewInset > 0) camera.setViewOffset(w, h, -viewInset, 0, w, h);
  else camera.clearViewOffset();
  camera.updateProjectionMatrix();
}

export function setViewInset(px) {
  const v = Math.max(0, Math.round(px || 0));
  if (!initialized || v === viewInset) return;
  viewInset = v;
  const el = canvasEl();
  applyViewInset(el.clientWidth || window.innerWidth, el.clientHeight || window.innerHeight);
  forceFrame = true;
  lastActive = performance.now();
}

function canvasEl() {
  return renderer.domElement;
}

function pick(clientX, clientY) {
  const rect = canvasEl().getBoundingClientRect();
  const ndc = new THREE.Vector2(
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -((clientY - rect.top) / rect.height) * 2 + 1
  );
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObjects(tileMeshes, false);
  if (!hits.length) return null;
  const h = hits[0].object.userData.hex;
  const key = hk(h.q, h.r);
  // Auch Felder im Nebel sind antippbar: Einheiten dürfen dorthin ziehen,
  // wenn das Feld als Ziel markiert ist. Was dort steht, entscheidet main.js
  // (versteckte Gegner bleiben unsichtbar und nicht anwählbar).
  if (!tiles.get(key)) return null;
  return key;
}

function resourceNode(type) {
  const g = new THREE.Group();
  const rnd = mulberry(7);
  if (type === 'fruit') {
    const trunk = new THREE.Mesh(geo('frTrunk', () => new THREE.CylinderGeometry(0.025, 0.035, 0.22, 5)), mat(0x6b4a2b));
    trunk.position.y = 0.11;
    g.add(trunk);
    const crownGeo = () => new THREE.IcosahedronGeometry(0.16, 0);
    const crown = new THREE.Mesh(geo('frCrown', crownGeo), mat(0x3e9140));
    crown.position.y = 0.26;
    g.add(crown);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + rnd() * 0.6;
      const apple = new THREE.Mesh(geo('frApple', () => new THREE.SphereGeometry(0.045, 6, 5)), mat(i % 2 ? 0xe0503a : 0xd2373c));
      apple.position.set(Math.cos(a) * 0.1, 0.26 + rnd() * 0.05, Math.sin(a) * 0.1);
      g.add(apple);
    }
  } else if (type === 'animals') {
    for (let i = 0; i < 2; i++) {
      const body = new THREE.Mesh(geo('anBody', () => new THREE.BoxGeometry(0.14, 0.1, 0.07)), mat(0x8a5a33));
      body.position.set(-0.06 + i * 0.14, 0.06 + rnd() * 0.02, (rnd() - 0.5) * 0.14);
      body.rotation.y = rnd() * Math.PI * 2;
      g.add(body);
      const head = new THREE.Mesh(geo('anHead', () => new THREE.IcosahedronGeometry(0.04, 0)), mat(0x9c6b3a));
      head.position.set(body.position.x + 0.09, body.position.y + 0.04, body.position.z + 0.02);
      g.add(head);
    }
  } else if (type === 'fish') {
    for (let i = 0; i < 3; i++) {
      const a = i * 2.1;
      const fish = new THREE.Mesh(geo('fiBody', () => new THREE.ConeGeometry(0.05, 0.17, 5)), mat(i === 1 ? 0xcfe9f5 : 0x9ccfe8));
      fish.rotation.z = Math.PI / 2;
      fish.rotation.y = a;
      fish.position.set(Math.cos(a) * 0.12, 0.05, Math.sin(a) * 0.12);
      fish.rotation.x = 0.4;
      g.add(fish);
    }
  } else if (type === 'minerals') {
    for (let i = 0; i < 4; i++) {
      const c = new THREE.Mesh(geo('miCryst', () => new THREE.OctahedronGeometry(0.06 + rnd() * 0.04, 0)), mat(i % 2 ? 0xb7bdd1 : 0x8992ab));
      c.position.set((rnd() - 0.5) * 0.3, 0.05 + rnd() * 0.05, (rnd() - 0.5) * 0.3);
      c.scale.y = 1.6;
      c.castShadow = true;
      g.add(c);
    }
  }
  for (const m of g.children) m.castShadow = true;
  return g;
}

// Hügel: zwei flache Kuppen am Rand, Sumpf: Tümpel und Schilf. Die Mitte
// bleibt frei für Einheiten, Wege und Gebäude.
function landscapeDecor(t, q, r) {
  let s = (q * 92837111) ^ (r * 689287499);
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const out = [];
  const turn = rnd() * Math.PI * 2;
  const at = (k, rad) => [Math.cos(turn + k * 2.3) * rad, Math.sin(turn + k * 2.3) * rad];
  if (t === 'hills') {
    const moundMat = mat(0x8c9142);
    for (let k = 0; k < 2; k++) {
      const m = new THREE.Mesh(geo('hillMound', () => new THREE.IcosahedronGeometry(0.26, 0)), moundMat);
      const [x, z] = at(k, 0.5);
      const sc = 0.8 + rnd() * 0.35;
      m.scale.set(sc, 0.45 * sc, sc);
      m.position.set(x, 0, z);
      m.rotation.y = rnd() * Math.PI;
      m.castShadow = true;
      m.receiveShadow = true;
      out.push(m);
    }
  } else {
    const pondMat = mat(0x3f6b5c);
    const reedMat = mat(0x8a9a4b);
    for (let k = 0; k < 3; k++) {
      const [x, z] = at(k, 0.42 + rnd() * 0.12);
      const pond = new THREE.Mesh(geo('swampPond', () => new THREE.CylinderGeometry(0.16, 0.16, 0.012, 7)), pondMat);
      pond.position.set(x, 0.006, z);
      pond.scale.set(1 + rnd() * 0.4, 1, 0.7 + rnd() * 0.3);
      pond.rotation.y = rnd() * Math.PI;
      out.push(pond);
      for (let i = 0; i < 3; i++) {
        const reed = new THREE.Mesh(geo('swampReed', () => new THREE.BoxGeometry(0.015, 0.16, 0.015)), reedMat);
        reed.position.set(x + (rnd() - 0.5) * 0.18, 0.08, z + (rnd() - 0.5) * 0.18);
        reed.rotation.z = (rnd() - 0.5) * 0.4;
        out.push(reed);
      }
    }
  }
  return out;
}

// Söldnerlager: zwei Zelte und ein Feldzeichen ohne Teamfarbe.
function campNode() {
  const g = new THREE.Group();
  const canvas = mat(0xd6c7a1);
  const canvas2 = mat(0xb9a77c);
  const wood = mat(0x5c4033);
  const tent = new THREE.Mesh(geo('campTent', () => new THREE.ConeGeometry(0.2, 0.28, 4)), canvas);
  tent.position.set(-0.08, 0.14, -0.06);
  tent.rotation.y = Math.PI / 4;
  g.add(tent);
  const small = new THREE.Mesh(geo('campTent2', () => new THREE.ConeGeometry(0.14, 0.2, 4)), canvas2);
  small.position.set(0.16, 0.1, 0.1);
  small.rotation.y = 0.3;
  g.add(small);
  const pole = new THREE.Mesh(geo('campPole', () => new THREE.CylinderGeometry(0.012, 0.012, 0.5, 5)), wood);
  pole.position.set(0.1, 0.25, -0.16);
  g.add(pole);
  const flag = new THREE.Mesh(geo('campFlag', () => new THREE.BoxGeometry(0.14, 0.09, 0.01)), mat(0x7f1d1d));
  flag.position.set(0.17, 0.44, -0.16);
  g.add(flag);
  // Feuerstelle aus Steinen.
  for (let k = 0; k < 5; k++) {
    const st = new THREE.Mesh(geo('campStone', () => new THREE.IcosahedronGeometry(0.025, 0)), mat(0x78716c));
    st.position.set(-0.12 + Math.cos(k * 1.26) * 0.06, 0.015, 0.16 + Math.sin(k * 1.26) * 0.06);
    g.add(st);
  }
  for (const m of g.children) m.castShadow = true;
  // Etwas größer als Ruinen, damit das Lager aus der Ferne auffällt.
  g.scale.setScalar(1.5);
  return g;
}

function ruinNode() {
  const g = new THREE.Group();
  const stone = mat(0xa8a29e);
  const dark = mat(0x78716c);
  const slab = new THREE.Mesh(geo('ruSlab', () => new THREE.BoxGeometry(0.42, 0.05, 0.32)), dark);
  slab.position.y = 0.025;
  g.add(slab);
  const heights = [0.34, 0.22, 0.12];
  [[-0.14, -0.08], [0.12, -0.1], [0.02, 0.1]].forEach(([x, z], i) => {
    const pil = new THREE.Mesh(geo('ruPillar' + i, () => new THREE.CylinderGeometry(0.045, 0.05, heights[i], 6)), stone);
    pil.position.set(x, 0.05 + heights[i] / 2, z);
    g.add(pil);
  });
  const lintel = new THREE.Mesh(geo('ruLintel', () => new THREE.BoxGeometry(0.34, 0.05, 0.08)), stone);
  lintel.position.set(-0.01, 0.41, -0.09);
  lintel.rotation.z = 0.12;
  g.add(lintel);
  for (const m of g.children) { m.castShadow = true; }
  return g;
}

function syncRuin(t, present) {
  if (!t || !!t.ruinNode === !!present) return;
  if (t.ruinNode) {
    t.mesh.remove(t.ruinNode);
    t.decor = t.decor.filter(d => d !== t.ruinNode);
    t.ruinNode = null;
    return;
  }
  const n = ruinNode();
  n.position.y = TERRAIN[t.terrain].height / 2 + 0.01;
  n.visible = t.seen;
  t.mesh.add(n);
  t.decor.push(n);
  t.ruinNode = n;
}

// --- Leuchttürme ----------------------------------------------------------------
// Hoch genug, um aus dem Nebel zu ragen: Orientierung von Beginn an. Die Lampe
// leuchtet (mit kreisendem Lichtkegel), sobald der Betrachter den Turm erreicht hat.

const lightNodes = new Map();
const lampOn = new THREE.MeshBasicMaterial({ color: 0xffd34d });
const lampOff = new THREE.MeshLambertMaterial({ color: 0x9ca3af, flatShading: true });

function lighthouseNode() {
  const g = new THREE.Group();
  const rock = new THREE.Mesh(geo('lhRock', () => new THREE.CylinderGeometry(0.5, 0.62, 0.22, 7)), mat(0x8b8f94));
  rock.position.y = 0.11;
  g.add(rock);
  const white = mat(0xf5f5f4), red = mat(0xd9443b);
  const parts = [[0.27, 0.24, 0.3, white], [0.24, 0.215, 0.24, red], [0.215, 0.19, 0.24, white], [0.19, 0.17, 0.2, red]];
  let y = 0.22;
  parts.forEach(([rb, rt, h, m], i) => {
    const seg = new THREE.Mesh(geo('lhSeg' + i, () => new THREE.CylinderGeometry(rt, rb, h, 10)), m);
    seg.position.y = y + h / 2;
    y += h;
    g.add(seg);
  });
  const gallery = new THREE.Mesh(geo('lhGallery', () => new THREE.CylinderGeometry(0.25, 0.25, 0.05, 10)), mat(0x3f3f46));
  gallery.position.y = y + 0.025;
  g.add(gallery);
  const lamp = new THREE.Mesh(geo('lhLamp', () => new THREE.CylinderGeometry(0.13, 0.13, 0.17, 10)), lampOff);
  lamp.position.y = y + 0.135;
  g.add(lamp);
  const roof = new THREE.Mesh(geo('lhRoof', () => new THREE.ConeGeometry(0.19, 0.2, 10)), red);
  roof.position.y = y + 0.32;
  g.add(roof);
  for (const m of g.children) m.castShadow = true;
  // Lichtkegel: flacher, halbtransparenter Strahl, der sich dreht.
  const beamGeo = geo('lhBeam', () => new THREE.ConeGeometry(0.32, 2.4, 12, 1, true).rotateZ(Math.PI / 2).translate(1.2, 0, 0));
  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.position.y = lamp.position.y;
  beam.renderOrder = 14;
  beam.visible = false;
  g.add(beam);
  g.userData = { lamp, beam };
  return g;
}

function syncLighthouses(state, viewer) {
  const keys = new Set(lighthouseKeys(state));
  for (const [k, g] of lightNodes) {
    if (!keys.has(k)) { scene.remove(g); lightNodes.delete(k); }
  }
  for (const k of keys) {
    let g = lightNodes.get(k);
    if (!g) {
      const [q, r] = k.split(',').map(Number);
      const p = toWorld(q, r);
      g = lighthouseNode();
      g.position.set(p.x, TERRAIN.ocean.height, p.z);
      g.userData.beam.rotation.y = (q * 7 + r * 3) % 6;
      scene.add(g);
      lightNodes.set(k, g);
    }
    const lit = !viewer || lighthouseFound(state, viewer, k);
    g.userData.lamp.material = lit ? lampOn : lampOff;
    g.userData.beam.visible = lit;
  }
}

function stepLighthouses(dt) {
  for (const g of lightNodes.values()) if (g.userData.beam.visible) g.userData.beam.rotation.y += dt * 0.9;
}

// --- Straßen -------------------------------------------------------------------
// Je Straßenfeld ein Knoten: Mittelstück plus Arme zu benachbarten Straßen,
// Städten und Brücken. Neu gebaut, wenn sich die Nachbarschaft ändert.

const ROAD_COLOR = 0xb4875a;

function roadNode(arms) {
  const g = new THREE.Group();
  const m = mat(ROAD_COLOR);
  const hub = new THREE.Mesh(geo('rdHub', () => new THREE.CylinderGeometry(0.13, 0.13, 0.02, 8)), m);
  hub.position.y = 0.01;
  g.add(hub);
  const len = Math.sqrt(3) / 2 * HEX_SIZE;
  for (const d of arms) {
    const [dq, dr] = DIRS[d];
    const p = toWorld(dq, dr);
    const arm = new THREE.Mesh(geo('rdArm', () => new THREE.BoxGeometry(len, 0.02, 0.18).translate(len / 2, 0, 0)), m);
    arm.rotation.y = -Math.atan2(p.z, p.x);
    arm.position.y = 0.01;
    g.add(arm);
  }
  for (const c of g.children) c.receiveShadow = true;
  return g;
}

// Straßen durch Wald und Gebirge: Bäume auf dem Weg fällen (Größe 0, damit
// die Sichtbarkeitslogik unberührt bleibt), den Gipfel verkleinern und von der
// Straße weg verschieben – es entsteht ein Pass.
function roadThroughDecor(t, sig) {
  const arms = sig ? [...sig.slice(1)].map(Number) : [];
  const env = { road: !!sig, arms };
  const best = sig ? freeCorner(arms) : null;
  // Bäume auf dem Weg rücken an den Rand zwischen die Straßenarme (der Wald
  // bleibt Wald); nur wenn dort kein Platz ist, verschwinden sie.
  const moved = new Map();
  if (sig) {
    const spots = [];
    for (let k = 0; k < 12; k++) {
      const ang = k * Math.PI / 6 + 0.26, vx = Math.cos(ang), vz = Math.sin(ang);
      for (const rad of [0.5, 0.36]) {
        const x = vx * rad, z = vz * rad;
        if (!onRoadPath(x, z, env, 0.26)) spots.push([x, z]);
      }
    }
    const taken = [];
    const keyOf = d => d.userData.tree.join(',');
    for (const d of t.decor) {
      if (!d.userData.tree || moved.has(keyOf(d))) continue;
      const [x, z] = d.userData.tree;
      if (!onRoadPath(x, z, env, 0.24)) { moved.set(keyOf(d), [x, z, 1]); taken.push([x, z]); }
    }
    for (const d of t.decor) {
      if (!d.userData.tree || moved.has(keyOf(d))) continue;
      // Nächster freier Platz mit Abstand zu anderen Bäumen.
      const [x, z] = d.userData.tree;
      let best = null;
      for (const sp of spots) {
        if (taken.some(([a, b]) => Math.hypot(a - sp[0], b - sp[1]) < 0.2)) continue;
        const dist = Math.hypot(sp[0] - x, sp[1] - z);
        if (!best || dist < best.dist) best = { sp, dist };
      }
      if (best) { taken.push(best.sp); moved.set(keyOf(d), [best.sp[0], best.sp[1], 0.8]); }
      else moved.set(keyOf(d), null);
    }
  }
  for (const d of t.decor) {
    if (d.userData.tree) {
      const [x, z] = d.userData.tree;
      const s = d.userData.size || 1;
      const spot = sig ? moved.get(d.userData.tree.join(',')) : [x, z, 1];
      const blocked = !spot;
      const f = blocked ? 0 : spot[2];
      if (d.userData.baseY == null) d.userData.baseY = d.position.y;
      if (!blocked) {
        const top = TERRAIN.forest.height / 2;
        d.position.set(spot[0], top + (d.userData.baseY - top) * f, spot[1]);
      }
      d.scale.setScalar(blocked ? 0.0001 : 1);
      if (!blocked && d.userData.size) d.scale.setScalar(s * f);
      if (!blocked && !d.userData.size) d.scale.set(f, (d.userData.trunkScale || d.scale.y || 1) * f, f);
    } else if (d.userData.peak || d.userData.snow) {
      if (d.userData.base == null) d.userData.base = d.position.y;
      const sc = sig ? 0.6 : 1;
      d.scale.setScalar(sc);
      d.position.x = sig ? best.vx * 0.38 : 0;
      d.position.z = sig ? best.vz * 0.38 : 0;
      // Kleinerer Gipfel sitzt tiefer, sonst schwebt er.
      const top = TERRAIN.mountain.height / 2;
      d.position.y = top + (d.userData.base - top) * sc;
    }
  }
}

function syncRoad(state, key, t) {
  const [q, r] = key.split(',').map(Number);
  let sig = '';
  if (roadAt(state, q, r)) {
    sig = 'r';
    DIRS.forEach(([dq, dr], d) => { if (onRoadNet(state, q + dq, r + dr)) sig += d; });
  }
  if (t.roadSig === sig) return;
  roadThroughDecor(t, sig);
  if (t.roadNode) {
    t.mesh.remove(t.roadNode);
    t.decor = t.decor.filter(d => d !== t.roadNode);
    t.roadNode = null;
  }
  t.roadSig = sig;
  if (!sig) return;
  const n = roadNode([...sig.slice(1)].map(Number));
  n.position.y = TERRAIN[t.terrain].height / 2 + 0.005;
  n.visible = t.seen;
  t.mesh.add(n);
  t.decor.push(n);
  t.roadNode = n;
}

// --- Brücken ----------------------------------------------------------------

function bridgeNode(axis) {
  const g = new THREE.Group();
  const wood = mat(0x8a5a33), dark = mat(0x5c3d22);
  const deck = new THREE.Mesh(geo('brDeck', () => new THREE.BoxGeometry(1.78, 0.07, 0.44)), wood);
  deck.castShadow = true;
  deck.receiveShadow = true;
  g.add(deck);
  for (const z of [-0.2, 0.2]) {
    const rail = new THREE.Mesh(geo('brRail', () => new THREE.BoxGeometry(1.7, 0.04, 0.04)), dark);
    rail.position.set(0, 0.13, z);
    g.add(rail);
    for (const x of [-0.75, -0.25, 0.25, 0.75]) {
      const post = new THREE.Mesh(geo('brPost', () => new THREE.BoxGeometry(0.04, 0.13, 0.04)), dark);
      post.position.set(x, 0.07, z);
      g.add(post);
    }
  }

  for (const x of [-0.42, 0.42]) {
    const pier = new THREE.Mesh(geo('brPier2', () => new THREE.CylinderGeometry(0.05, 0.06, 0.5, 6)), dark);
    pier.position.set(x, -0.25, 0);
    g.add(pier);
  }
  // Brücke entlang der Achse zwischen den beiden Ufern ausrichten.
  const [dq, dr] = DIRS[axis];
  const w = toWorld(dq, dr);
  g.rotation.y = -Math.atan2(w.z, w.x);
  return g;
}


// Schiffe unter Brücken: Masten umlegen (wie bei Flussschiffen üblich), Rumpf
// liegt etwas tiefer. Animiert in stepMasts.
function stepMasts(dt) {
  for (const node of unitNodes.values()) {
    const m = node.group.userData.masts;
    if (!m || !m.length) continue;
    const want = node.underBridge ? 1 : 0;
    node.mastFold = node.mastFold ?? 0;
    if (node.mastFold === want) continue;
    node.mastFold += Math.sign(want - node.mastFold) * Math.min(Math.abs(want - node.mastFold), dt * 2.5);
    const k = node.mastFold * node.mastFold * (3 - 2 * node.mastFold);
    for (const h of m) h.rotation.z = 1.45 * k;
  }
}

// Einheiten, die noch handeln können, atmen leicht (Höhe hebt und senkt sich
// minimal): Das Feld wirkt lebendig, und man sieht, wer noch dran ist. Aus bei
// niedriger Grafikstufe und bei "Bewegung reduzieren".
const CALM_MOTION = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
function stepBreath(now) {
  const on = gfx !== 'low' && !CALM_MOTION;
  for (const [id, node] of unitNodes) {
    if (node.moving || node.dying || now < (node.busyUntil || 0)) continue;
    const g = node.group;
    if (on && !node.acted && g.visible) {
      if (node.phase == null) node.phase = (String(id).split('').reduce((a, c) => a + c.charCodeAt(0), 0) % 17) * 0.37;
      const k = Math.sin(now / 520 + node.phase);
      g.scale.set(1 - 0.012 * k, 1 + 0.035 * k, 1 - 0.012 * k);
      node.breathing = true;
    } else if (node.breathing) {
      g.scale.setScalar(1);
      node.breathing = false;
    }
  }
}

function syncBridge(t, axis) {
  const want = axis == null ? null : axis;
  if (!t || (t.bridgeAxis ?? null) === want) return;
  if (t.bridgeNode) {
    t.mesh.remove(t.bridgeNode);
    t.decor = t.decor.filter(d => d !== t.bridgeNode);
    t.bridgeNode = null;
  }
  t.bridgeAxis = want;
  if (want == null) return;
  const n = bridgeNode(axis);
  // Fahrbahn etwas über Ufer-Höhe (Land 0.5), damit Schiffe mit umgelegtem
  // Mast darunter durchpassen; relativ zur Kachelmitte.
  n.position.y = 0.6 - TERRAIN[t.terrain].height / 2;
  n.visible = t.seen;
  t.mesh.add(n);
  t.decor.push(n);
  t.bridgeNode = n;
}

// --- Nebel ------------------------------------------------------------------
// Eine durchgehende Nebelfläche über der ganzen Karte. Ihre Deckkraft kommt
// aus einer Textur, in die jedes unentdeckte Feld als weicher Kreis gemalt
// wird: innen gleichmäßig dicht, am Rand ein sanfter Übergang – keine
// Flecken, kein Muster. Die Fläche liegt knapp über den Feldern, damit der
// Rand auch beim Drehen/Neigen zu den Feldern passt (unentdeckte Berge
// werden dafür flach gezeichnet). Zielfelder werden freigelegt.

const FOG_Y = 0.62;          // Höhe der Nebelfläche (Land 0.5)
const FOG_COLOR = 0xdde4ea;
const FOG_PX = 10;           // Texturpixel pro Welteinheit
// Radius des weichen Kreises je Feld (Weltmaß). Der voll deckende Kern
// (FOG_CORE) reicht über die Feldecken (Abstand 1) hinaus, sonst schimmern
// dort die Fugen zwischen den Feldern durch.
const FOG_RADIUS = 1.45;
const FOG_CORE = 0.76;
let fog = null;
let fogClear = new Set();

function buildFog() {
  if (fog) {
    scene.remove(fog.mesh);
    fog.mesh.material.alphaMap?.dispose();
    fog.mesh.material.dispose();
    fog.mesh.geometry.dispose();
  }
  const b = mapBounds();
  const pad = 3;
  const minX = b.minX - pad, minZ = b.minZ - pad;
  const w = b.maxX - b.minX + pad * 2, h = b.maxZ - b.minZ + pad * 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * FOG_PX);
  canvas.height = Math.ceil(h * FOG_PX);
  // Die Textur ist eine undurchsichtige Graustufen-Maske (schwarz = klar,
  // weiß = Nebel) und dient nur als alphaMap; die Farbe kommt allein aus dem
  // Material. Eine halbtransparente Leinwand würde Safari beim Hochladen
  // ent-multiplizieren: das Rauschen seiner Verlaufs-Glättung wird bei kleiner
  // Deckkraft vervielfacht und erscheint als bunte Punkte am Nebelrand.
  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ alphaMap: tex, color: FOG_COLOR, transparent: true, depthWrite: false, fog: false })
  );
  mesh.position.set(minX + w / 2, FOG_Y, minZ + h / 2);
  mesh.renderOrder = 12;
  scene.add(mesh);
  const cells = [];
  for (const [key, t] of tiles) {
    const [q, r] = key.split(',').map(Number);
    const p = toWorld(q, r);
    cells.push({ key, t, px: (p.x - minX) * FOG_PX, pz: (p.z - minZ) * FOG_PX, level: 1 });
  }
  fog = { mesh, tex, canvas, ctx: canvas.getContext('2d', { alpha: false }), cells, dirty: true };
}

function paintFog() {
  const { ctx, canvas, cells } = fog;
  // Schwarzer Grund, weiße Kreise darüber: Überlagerungen ergeben dieselbe
  // Deckkraft wie zuvor (a + b·(1 − a)), nur als Grauwert.
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const rad = FOG_RADIUS * FOG_PX;
  for (const c of cells) {
    if (c.level <= 0.005) continue;
    const gr = ctx.createRadialGradient(c.px, c.pz, 0, c.px, c.pz, rad);
    gr.addColorStop(0, `rgba(255,255,255,${c.level})`);
    gr.addColorStop(FOG_CORE, `rgba(255,255,255,${c.level})`);
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gr;
    ctx.fillRect(c.px - rad, c.pz - rad, rad * 2, rad * 2);
  }
  fog.tex.needsUpdate = true;
}

function stepFog(now, dt) {
  if (!fog) return;
  const k = Math.min(1, dt * 6);
  let changed = fog.dirty;
  for (const c of fog.cells) {
    const want = !c.t.seen && !fogClear.has(c.key) ? 1 : 0;
    if (c.level === want) continue;
    c.level += (want - c.level) * k;
    if (Math.abs(c.level - want) < 0.02) c.level = want;
    changed = true;
  }
  if (changed) {
    fog.dirty = false;
    paintFog();
  }
}

// Unentdeckte Felder tragen selbst die Nebelfarbe (unbeleuchtet), liegen
// flach (Berge ragen sonst heraus) und stoßen lückenlos aneinander. Was an
// Kanten unter der Nebelfläche durchscheint, hat so dieselbe Farbe – keine
// Fugenlinien im Nebel.
const fogTileMat = new THREE.MeshBasicMaterial({ color: FOG_COLOR, fog: false });
// Freigelegtes Zugziel im Unentdeckten: mittleres Grau, damit die helle
// Markierung darauf gut sichtbar ist.
const fogTargetMat = new THREE.MeshBasicMaterial({ color: 0x8b97a3, fog: false });
let fogClearTiles = [];

function applyFogClear() {
  for (const t of fogClearTiles) if (!t.seen) t.mesh.material = fogTileMat;
  fogClearTiles = [];
  for (const k of fogClear) {
    const t = tiles.get(k);
    if (t && !t.seen) { t.mesh.material = fogTargetMat; fogClearTiles.push(t); }
  }
}
function flattenUnseen(t) {
  const h = TERRAIN[t.terrain].height;
  const y = t.seen || h <= 0.5 ? 1 : 0.5 / h;
  const xz = t.seen ? 1 : 1 / TILE_GAP;
  if (t.mesh.scale.y !== y || t.mesh.scale.x !== xz) {
    t.mesh.scale.set(xz, y, xz);
    t.mesh.position.y = (h * y) / 2;
  }
}

// --- Minikarte --------------------------------------------------------------

let mini = null;
export function initMinimap(canvas, onJump) {
  mini = { canvas, ctx: canvas.getContext('2d'), state: null, viewer: null, last: 0, onJump };
  const jump = e => {
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width * canvas.width;
    const y = (e.clientY - rect.top) / rect.height * canvas.height;
    const { scale, ox, oz } = miniFrame();
    const key = fromWorldKey((x - ox) / scale, (y - oz) / scale);
    if (key && mini.onJump) mini.onJump(key);
  };
  canvas.addEventListener('pointerdown', e => { e.stopPropagation(); jump(e); });
}

function fromWorldKey(x, z) {
  // Nächste Kachel suchen (Karte ist klein, ein Durchlauf reicht).
  let best = null, bd = Infinity;
  forEachHex((q, r) => {
    const p = toWorld(q, r);
    const d = (p.x - x) ** 2 + (p.z - z) ** 2;
    if (d < bd) { bd = d; best = [q, r]; }
  });
  return best && bd < 4 ? best : null;
}

function miniFrame() {
  const b = mapBounds();
  const W = mini.canvas.width, H = mini.canvas.height, pad = 6;
  const scale = Math.min((W - pad * 2) / (b.maxX - b.minX + 2), (H - pad * 2) / (b.maxZ - b.minZ + 2));
  const ox = (W - (b.maxX - b.minX) * scale) / 2 - b.minX * scale;
  const oz = (H - (b.maxZ - b.minZ) * scale) / 2 - b.minZ * scale;
  return { scale, ox, oz };
}

const cssColor = c => '#' + c.toString(16).padStart(6, '0');

export function drawMinimap(state, viewer) {
  if (!mini || !state) return;
  mini.state = state;
  mini.viewer = viewer;
  paintMinimap();
}

function paintMinimap() {
  const { ctx, canvas, state, viewer } = mini;
  if (!state || !initialized) return;
  // Gehört der gemerkte Stand zu einer anderen Kartengröße (gerade neues Spiel), aussetzen.
  if (state.terrain.length !== MAP_W * MAP_H) return;
  const { scale, ox, oz } = miniFrame();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#1e3a5f';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const explored = exploredSet(state, viewer);
  const visible = explored ? visibleKeys(state, viewer) : null;
  const rad = scale * 0.9;
  const dot = (q, r, size, color) => {
    const p = toWorld(q, r);
    ctx.fillStyle = color;
    ctx.fillRect(ox + p.x * scale - size / 2, oz + p.z * scale - size / 2, size, size);
  };
  forEachHex((q, r) => {
    const k = hk(q, r);
    const p = toWorld(q, r);
    if (explored && !explored.has(k)) ctx.fillStyle = '#374151';
    else ctx.fillStyle = cssColor(TERRAIN[state.terrain[r * MAP_W + q]].color);
    ctx.beginPath();
    ctx.arc(ox + p.x * scale, oz + p.z * scale, rad, 0, Math.PI * 2);
    ctx.fill();
    if (visible && explored.has(k) && !visible.has(k)) {
      ctx.fillStyle = 'rgba(15,23,42,0.35)';
      ctx.fill();
    }
    if (state.bridges && state.bridges[k] != null && (!explored || explored.has(k))) dot(q, r, rad, '#8a5a33');
  });
  for (const c of state.cities) {
    const v = cityView(state, viewer, c);
    if (!v) continue;
    dot(c.q, c.r, rad * 2.4, '#111827');
    dot(c.q, c.r, rad * 1.7, v.owner ? cssColor(ownerColor(v.owner)) : '#d4d4d8');
  }
  for (const u of state.units) {
    if (explored && u.owner !== viewer && !isVisible(state, viewer, u.q, u.r)) continue;
    dot(u.q, u.r, rad * 1.3, !viewer ? cssColor(ownerColor(u.owner)) : u.owner === viewer ? '#ffffff' : '#ef4444');
  }
  // Kameraausschnitt als Rahmen um das Blickziel.
  const t = controls.target;
  const span = camera.position.distanceTo(t) * 0.55;
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(ox + (t.x - span * camera.aspect * 0.6) * scale, oz + (t.z - span * 0.45) * scale,
    span * camera.aspect * 1.2 * scale, span * 0.9 * scale);
}

// Der Kamerarahmen folgt dem Schwenken – etwa viermal pro Sekunde.
function stepMinimap(now) {
  if (!mini || !mini.state || now - mini.last < 250) return;
  mini.last = now;
  paintMinimap();
}

// --- Markierungen für Einheiten, die noch handeln können --------------------

let idleMarkers = [];
// Abgedunkelt wird erst, wenn die Einheit fertig ist: Rückzug/Durchhalten
// dürfen nach dem Angriff mit restlicher Bewegung noch weiterziehen.
function spent(u) {
  return !!u.acted && !(u.mp > 0 && (hasAbility(u.type, 'escape') || hasAbility(u.type, 'persist')));
}

export function setIdleMarkers(units) {
  if (!initialized) return;
  for (const m of idleMarkers) idleGroup.remove(m);
  idleMarkers = [];
  const markGeo = geo('idleMark', () => new THREE.OctahedronGeometry(0.11, 0));
  const markMat = geo('idleMat', () => new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
  for (const u of units) {
    const m = new THREE.Mesh(markGeo, markMat);
    const p = toWorld(u.q, u.r);
    m.position.set(p.x, unitTop(hk(u.q, u.r), u.type) + 1.3, p.z);
    m.scale.set(1, 1.6, 1);
    m.userData.base = m.position.y;
    m.userData.phase = (u.q * 7 + u.r * 3) % 10;
    idleGroup.add(m);
    idleMarkers.push(m);
  }
}

// Rote, pulsierende Ringe um bedrohte eigene Städte.
let threatRings = [];
export function setThreatMarkers(cities) {
  if (!initialized) return;
  for (const m of threatRings) { idleGroup.remove(m); m.material.dispose(); }
  threatRings = [];
  const ringGeo = geo('threatRing', () => new THREE.RingGeometry(0.72, 0.86, 6).rotateX(-Math.PI / 2).rotateY(Math.PI / 6));
  for (const c of cities) {
    const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
      color: 0xef4444, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide
    }));
    const p = toWorld(c.q, c.r);
    m.position.set(p.x, hexTop(hk(c.q, c.r)) + 0.03, p.z);
    m.renderOrder = 13;
    idleGroup.add(m);
    threatRings.push(m);
  }
}

// Tutorial: weißer, pulsierender Ring um das Feld, über das der Schritt spricht.
let tutorRing = null;
export function setTutorMarker(tile) {
  if (!initialized) return;
  const key = tile ? hk(tile[0], tile[1]) : null;
  if (tutorRing && tutorRing.userData.key === key) return;
  if (tutorRing) { idleGroup.remove(tutorRing); tutorRing.material.dispose(); tutorRing = null; }
  if (!key || !tiles.get(key)) return;
  const ringGeo = geo('tutorRing', () => new THREE.RingGeometry(0.78, 0.94, 6).rotateX(-Math.PI / 2).rotateY(Math.PI / 6));
  const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }));
  const p = toWorld(tile[0], tile[1]);
  m.position.set(p.x, hexTop(key) + 0.06, p.z);
  m.renderOrder = 14;
  m.userData.key = key;
  idleGroup.add(m);
  tutorRing = m;
}

// Spielbeginn: großer Ring in der Stammesfarbe um die eigene Hauptstadt, der
// sich zusammenzieht und nach ein paar Sekunden ausblendet.
let startRing = null;
export function markStart(q, r, color, ms = 4200) {
  if (!initialized) return;
  const key = hk(q, r);
  if (!tiles.get(key)) return;
  if (startRing) { idleGroup.remove(startRing); startRing.material.dispose(); }
  const ringGeo = geo('startRing', () => new THREE.RingGeometry(0.8, 1.0, 6).rotateX(-Math.PI / 2).rotateY(Math.PI / 6));
  const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
  const p = toWorld(q, r);
  m.position.set(p.x, hexTop(key) + 0.07, p.z);
  m.renderOrder = 13;
  m.userData.t0 = performance.now();
  m.userData.ms = ms;
  idleGroup.add(m);
  startRing = m;
  forceFrame = true;
}

function stepIdleMarkers(now) {
  if (startRing) {
    const k = (now - startRing.userData.t0) / startRing.userData.ms;
    if (k >= 1) { idleGroup.remove(startRing); startRing.material.dispose(); startRing = null; }
    else {
      // Von groß (drei Felder) auf die Stadt zusammenziehen, dann pulsieren und verblassen.
      const s = k < 0.3 ? 3.2 - (k / 0.3) * 2.1 : 1.1 + Math.sin(now / 200) * 0.06;
      startRing.scale.set(s, 1, s);
      startRing.material.opacity = Math.min(1, k * 8) * (k > 0.75 ? (1 - k) / 0.25 : 1) * 0.95;
      forceFrame = true;
    }
  }
  if (tutorRing) {
    tutorRing.material.opacity = 0.55 + Math.sin(now / 220) * 0.4;
    const s = 1.02 + Math.sin(now / 220) * 0.06;
    tutorRing.scale.set(s, 1, s);
  }
  for (const m of threatRings) {
    m.material.opacity = 0.45 + Math.sin(now / 280) * 0.35;
    const s = 1 + Math.sin(now / 280) * 0.04;
    m.scale.set(s, 1, s);
  }
  for (const m of idleMarkers) {
    m.position.y = m.userData.base + Math.sin(now / 260 + m.userData.phase) * 0.06;
    m.rotation.y = now / 600;
  }
}

// --- Gebäude-Umgebung -------------------------------------------------------------

const HEX_R = HEX_SIZE * TILE_GAP;            // Eckradius eines Feldes
const HEX_A = HEX_R * Math.sqrt(3) / 2;       // Abstand Mitte–Kante
const DIR_VEC = DIRS.map(([dq, dr]) => { const p = toWorld(dq, dr); const l = Math.hypot(p.x, p.z); return [p.x / l, p.z / l]; });

// Straßenarme und (für den Hafen) Richtungen mit begehbarem Land.
function tileEnv(state, key, imp) {
  const [q, r] = key.split(',').map(Number);
  const arms = [];
  if (roadAt(state, q, r)) DIRS.forEach(([dq, dr], d) => { if (onRoadNet(state, q + dq, r + dr)) arms.push(d); });
  const env = {
    arms, road: roadAt(state, q, r),
    terrain: state.terrain[r * MAP_W + q],
    occupied: state.units.some(u => u.q === q && u.r === r)
  };
  if (imp === 'port') {
    env.land = [];
    DIRS.forEach(([dq, dr], d) => {
      const nq = q + dq, nr = r + dr;
      if (nq < 0 || nr < 0 || nq >= MAP_W || nr >= MAP_H) return;
      if (TERRAIN[state.terrain[nr * MAP_W + nq]].walkable) env.land.push(d);
    });
  }
  return env;
}

function insideHex(x, z, a = HEX_A) {
  const ax = Math.abs(x), az = Math.abs(z);
  return ax <= a && ax * 0.5 + az * (Math.sqrt(3) / 2) <= a;
}

// Liegt der Punkt auf einer Straße (Arm oder Mittelstück)?
function onRoadPath(x, z, env, width = 0.13) {
  if (!env.road) return false;
  if (Math.hypot(x, z) < 0.17) return true;
  for (const d of env.arms || []) {
    const [ux, uz] = DIR_VEC[d];
    const along = x * ux + z * uz, across = Math.abs(x * uz - z * ux);
    if (along > -0.05 && across < width) return true;
  }
  return false;
}

// Platz für ein Gebäude: Mitte, oder bei Straßen die Ecke mit dem größten
// Abstand zu allen Straßenarmen.
function buildingSpot(env) {
  // Mitte nur, wenn dort nichts anderes steht: Straße, Einheit, Bäume, Berggipfel.
  const crowded = env.road || env.occupied || env.terrain === 'forest' || env.terrain === 'mountain';
  if (!crowded) return [0, 0, 1];
  const { vx, vz } = freeCorner(env.arms || []);
  // Auf Bergen außerhalb des Gipfels (Radius 0,52), sonst etwas näher zur Mitte.
  const rad = env.terrain === 'mountain' ? 0.64 : 0.42;
  return [vx * rad, vz * rad, env.terrain === 'mountain' ? 0.75 : 0.85];
}

// Richtung zur Feldecke mit dem größten Winkelabstand zu allen Straßenarmen.
function freeCorner(arms) {
  let best = null;
  for (let k = 0; k < 6; k++) {
    const ang = Math.PI / 6 + k * Math.PI / 3, vx = Math.cos(ang), vz = Math.sin(ang);
    const gap = Math.min(Math.PI, ...arms.map(d => Math.acos(Math.max(-1, Math.min(1, vx * DIR_VEC[d][0] + vz * DIR_VEC[d][1])))));
    if (!best || gap > best.gap) best = { vx, vz, gap };
  }
  return best;
}

// Acker über das ganze Feld: Furchen (Erde) mit Pflanzen, Feldweg wo die
// Straße durchläuft. Instanziert, damit viele Felder billig bleiben.
function farmNode(env) {
  const g = new THREE.Group();
  const soil = [], crops = [];
  const margin = HEX_A - 0.05;
  for (let z = -0.78; z <= 0.78; z += 0.105) {
    let start = null;
    const flush = xEnd => {
      if (start != null && xEnd - start > 0.06) soil.push([start, xEnd, z]);
      start = null;
    };
    for (let x = -0.9; x <= 0.9; x += 0.02) {
      const ok = insideHex(x, z, margin) && !onRoadPath(x, z, env);
      if (ok && start == null) start = x;
      if (!ok) flush(x);
    }
    flush(0.9);
  }
  const soilMat = mat(0x7a5230);
  const soilGeo = geo('fmRow', () => new THREE.BoxGeometry(1, 0.025, 0.06));
  const rows = new THREE.InstancedMesh(soilGeo, soilMat, soil.length);
  const m4 = new THREE.Matrix4();
  soil.forEach(([x0, x1, z], i) => {
    m4.compose(new THREE.Vector3((x0 + x1) / 2, 0.0125, z), new THREE.Quaternion(), new THREE.Vector3(x1 - x0, 1, 1));
    rows.setMatrixAt(i, m4);
    for (let x = x0 + 0.03; x < x1 - 0.02; x += 0.07) crops.push([x, z]);
  });
  rows.receiveShadow = true;
  g.add(rows);
  const cropGeo = geo('fmCrop', () => new THREE.ConeGeometry(0.024, 0.06, 4));
  const plants = new THREE.InstancedMesh(cropGeo, mat(0x6fbf3f), crops.length);
  const tint = new THREE.Color();
  crops.forEach(([x, z], i) => {
    m4.makeTranslation(x, 0.055, z);
    plants.setMatrixAt(i, m4);
    plants.setColorAt(i, tint.setHex((Math.round(x * 50) + Math.round(z * 30)) % 3 ? 0x6fbf3f : 0x54a63a));
  });
  // Die 6 cm hohen Pflanzen werfen keinen sichtbaren Schatten, kosteten in der
  // Schattenkarte aber hunderttausende Dreiecke.
  g.add(plants);
  return g;
}

// Hafen: Kaimauern bis auf Landhöhe an den Landseiten, niedrige Molen zum
// Wasser, eine Einfahrt zur offenen See – in der Mitte das Hafenbecken, in
// dem die Schiffe liegen. Stege überbrücken die Fuge zum Land.
function portNode(env) {
  const g = new THREE.Group();
  const land = new Set(env.land || []);
  const quayH = Math.max(0.12, TERRAIN.field.height - env.base);
  const stone = mat(0xa8a29e), wood = mat(0x8a5a33);
  // Einfahrt: die Wasserseite gegenüber dem Land (Mittel der Landrichtungen).
  let mx = 0, mz = 0;
  for (const d of land) { mx += DIR_VEC[d][0]; mz += DIR_VEC[d][1]; }
  let open = -1, bestDot = Infinity;
  for (let d = 0; d < 6; d++) {
    if (land.has(d)) continue;
    const dot = DIR_VEC[d][0] * mx + DIR_VEC[d][1] * mz;
    if (dot < bestDot) { bestDot = dot; open = d; }
  }
  const edgeLen = HEX_R * 0.98;
  for (let d = 0; d < 6; d++) {
    if (d === open) continue;
    const [ux, uz] = DIR_VEC[d];
    const isLand = land.has(d);
    const h = isLand ? quayH : 0.1;
    const depth = isLand ? 0.2 : 0.09;
    const wall = new THREE.Mesh(geo(`ptWall${isLand}|${h.toFixed(3)}`, () => new THREE.BoxGeometry(edgeLen, h, depth)), stone);
    const dist = HEX_A - depth / 2 + (isLand ? 0.04 : 0);
    wall.position.set(ux * dist, h / 2, uz * dist);
    wall.rotation.y = -Math.atan2(uz, ux) + Math.PI / 2;
    wall.castShadow = true; wall.receiveShadow = true;
    g.add(wall);
    if (isLand) {
      // Steg vom Kai ins Becken.
      const pier = new THREE.Mesh(geo('ptPier', () => new THREE.BoxGeometry(0.34, 0.03, 0.1)), wood);
      const pd = HEX_A - 0.32;
      pier.position.set(ux * pd, Math.min(h, 0.14), uz * pd);
      pier.rotation.y = -Math.atan2(uz, ux);
      g.add(pier);
      for (const side of [-1, 1]) {
        const post = new THREE.Mesh(geo('ptPost', () => new THREE.CylinderGeometry(0.015, 0.015, 0.2, 5)), wood);
        post.position.set(ux * (pd - 0.14) - uz * side * 0.05, 0.06, uz * (pd - 0.14) + ux * side * 0.05);
        g.add(post);
      }
    }
  }
  // Lagerhaus und Kran auf der ersten Landseite (sonst auf einer Mole).
  const home = land.size ? [...land][0] : (open + 3) % 6;
  const [hx, hz] = DIR_VEC[home];
  const top = land.size ? quayH : 0.1;
  const shed = new THREE.Mesh(geo('ptShed', () => new THREE.BoxGeometry(0.2, 0.13, 0.13)), mat(0x6b4a2b));
  const sd = HEX_A - 0.1;
  shed.position.set(hx * sd + hz * 0.2, top + 0.065, hz * sd - hx * 0.2);
  shed.rotation.y = -Math.atan2(hz, hx) + Math.PI / 2;
  shed.castShadow = true;
  g.add(shed);
  const roof = new THREE.Mesh(geo('ptRoof2', () => new THREE.ConeGeometry(0.15, 0.08, 4)), mat(0x9c6b3a));
  roof.position.set(shed.position.x, top + 0.17, shed.position.z);
  roof.rotation.y = Math.PI / 4 + shed.rotation.y;
  g.add(roof);
  const mast = new THREE.Mesh(geo('ptCrane', () => new THREE.BoxGeometry(0.03, 0.34, 0.03)), wood);
  mast.position.set(hx * sd - hz * 0.22, top + 0.17, hz * sd + hx * 0.22);
  g.add(mast);
  const arm = new THREE.Mesh(geo('ptArm', () => new THREE.BoxGeometry(0.26, 0.025, 0.025).translate(-0.1, 0, 0)), wood);
  arm.position.set(mast.position.x, top + 0.33, mast.position.z);
  arm.rotation.y = -Math.atan2(hz, hx);
  g.add(arm);
  return g;
}

// Größe im Verhältnis zu Städten, Einheiten und Monumenten angleichen.
const BUILDING_SCALE = { watchtower: 1.3, fishhut: 1.3, temple: 1.5, market: 1.6, forge: 1.35, sawmill: 1.3, mine: 1.3, mill: 1.2, monastery: 1.35 };

function improvementNode(type, env = {}) {
  if (type === 'farm') return farmNode(env);
  if (type === 'port') return portNode(env);
  const g = buildingNode(type);
  // Gebäude weichen Straßen, Einheiten, Bäumen und Gipfeln aus.
  const [x, z, sc] = buildingSpot(env);
  g.position.set(x, 0, z);
  g.scale.setScalar(sc * (BUILDING_SCALE[type] || 1));
  const wrap = new THREE.Group();
  wrap.add(g);
  return wrap;
}

function mulberry(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function buildTiles(state) {
  const trunkGeo = geo('tree_trunk', () => new THREE.CylinderGeometry(0.04, 0.05, 0.22, 5));
  const foliageGeo = geo('tree_foliage', () => new THREE.ConeGeometry(0.2, 0.46, 5));
  const trunkMat = mat(0x5c4033);
  const foliageMat = mat(0x2e7d32);
  const foliageMat2 = mat(0x256b28);
  const peakGeo = geo('mountain_peak', () => new THREE.ConeGeometry(0.52, 0.82, 6));
  const snowGeo = geo('mountain_snow', () => new THREE.ConeGeometry(0.26, 0.32, 6));
  const peakMat = mat(0x6b7280);
  const snowMat = mat(0xf9fafb);

  for (let r = 0; r < MAP_H; r++) {
    for (let q = 0; q < MAP_W; q++) {
      const t = state.terrain[r * MAP_W + q];
      const def = TERRAIN[t];
      // Über den globalen Cache, damit ein Neuaufbau der Karte keine neuen
      // Geometrien anlegt (die alten würden nie freigegeben).
      const tileGeo = geo('tile' + def.height, () => new THREE.CylinderGeometry(HEX_SIZE * TILE_GAP, HEX_SIZE * TILE_GAP, def.height, 6));
      const baseMat = mat(def.color);
      const mesh = new THREE.Mesh(tileGeo, baseMat);
      const p = toWorld(q, r);
      mesh.position.set(p.x, def.height / 2, p.z);
      mesh.receiveShadow = true;
      mesh.castShadow = t === 'mountain';
      mesh.userData.hex = { q, r };
      scene.add(mesh);
      tileMeshes.push(mesh);
      const decor = [];
      tiles.set(hk(q, r), { mesh, baseMat, top: def.height, terrain: t, decor, seen: true, lit: true, imp: null, impNode: null, ruinNode: null, bridgeAxis: null, bridgeNode: null });

      if (t === 'forest') {
        let s = (q * 73856093) ^ (r * 19349663);
        const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
        const spots = [
          [-0.22, -0.12], [0.03, -0.2], [0.24, -0.02], [0.12, 0.22], [-0.2, 0.14]
        ];
        const n = 3 + ((q * 7 + r * 13) % 3);
        for (let i = 0; i < n; i++) {
          const sp = spots[i % spots.length];
          const jx = (rnd() - 0.5) * 0.08;
          const jz = (rnd() - 0.5) * 0.08;
          const sc = 0.85 + rnd() * 0.4;
          const trunk = new THREE.Mesh(trunkGeo, trunkMat);
          trunk.position.set(sp[0] + jx, def.height / 2 + 0.11, sp[1] + jz);
          trunk.scale.set(1, sc, 1);
          trunk.userData.trunkScale = sc;
          trunk.castShadow = true;
          trunk.userData.tree = [trunk.position.x, trunk.position.z];
          mesh.add(trunk);
          decor.push(trunk);
          const foliage = new THREE.Mesh(foliageGeo, rnd() < 0.5 ? foliageMat : foliageMat2);
          foliage.position.set(sp[0] + jx, def.height / 2 + 0.45 * sc, sp[1] + jz);
          foliage.scale.set(sc, sc, sc);
          foliage.castShadow = true;
          foliage.userData.tree = [foliage.position.x, foliage.position.z];
          foliage.userData.size = sc;
          mesh.add(foliage);
          decor.push(foliage);
        }
      } else if (t === 'mountain') {
        const peak = new THREE.Mesh(peakGeo, peakMat);
        peak.position.y = def.height / 2 + 0.41;
        peak.rotation.y = 0.4;
        peak.castShadow = true;
        peak.userData.peak = true;
        mesh.add(peak);
        decor.push(peak);
        const snow = new THREE.Mesh(snowGeo, snowMat);
        snow.position.y = def.height / 2 + 0.68;
        snow.castShadow = true;
        snow.userData.snow = true;
        mesh.add(snow);
        decor.push(snow);
      } else if (t === 'hills' || t === 'swamp') {
        for (const d of landscapeDecor(t, q, r)) {
          d.position.y += def.height / 2;
          mesh.add(d);
          decor.push(d);
        }
      }
      const camp = state.camps ? state.camps[hk(q, r)] : null;
      if (camp) {
        const cn = campNode();
        cn.position.y = def.height / 2 + 0.01;
        mesh.add(cn);
        decor.push(cn);
      }
      const res = state.resources ? state.resources[hk(q, r)] : null;
      if (res) {
        const rn = resourceNode(res);
        rn.position.y = def.height / 2 + 0.02;
        mesh.add(rn);
        decor.push(rn);
      }
      const imp = state.improvements ? state.improvements[hk(q, r)] : null;
      syncImprovement(tiles.get(hk(q, r)), imp, imp ? tileEnv(state, hk(q, r), imp) : {});
    }
  }
}

// Gebäude auf einer Kachel an den Spielstand anpassen (auch für Gebäude,
// die erst während der Partie gebaut werden).
// Gebäude passen sich der Umgebung an: Felder und Gebäude lassen Straßen frei,
// der Hafen baut Kaimauern und Stege zum angrenzenden Land.
function syncImprovement(t, imp, env = {}) {
  if (!t) return;
  const sig = imp ? `${imp}|${env.terrain || ''}|${(env.arms || []).join('')}|${imp === 'port' ? (env.land || []).join('') : ''}|${env.occupied ? 'u' : ''}` : '';
  if ((t.impSig || '') === sig) return;
  if (t.impNode) {
    t.mesh.remove(t.impNode);
    t.decor = t.decor.filter(d => d !== t.impNode);
    t.impNode = null;
  }
  t.imp = imp || null;
  t.impSig = sig;
  if (!imp) return;
  const inode = improvementNode(imp, { ...env, base: TERRAIN[t.terrain].height });
  inode.position.y = TERRAIN[t.terrain].height / 2 + 0.02;
  inode.visible = t.seen;
  t.mesh.add(inode);
  t.decor.push(inode);
  t.impNode = inode;
}

// Alles vom vorherigen Spiel entfernen, damit eine neue Karte (neues Spiel,
// geladener Spielstand, Online-Partie) korrekt aufgebaut wird. Geometrien und
// Materialien von Feldern, Städten und Leuchttürmen sind alle geteilt; nur
// Einheiten besitzen eigene (Teamfarben, Lebensanzeige).
function clearBoard() {
  for (const t of tiles.values()) {
    scene.remove(t.mesh);
  }
  tiles.clear();
  tileMeshes = [];
  for (const node of unitNodes.values()) disposeUnitNode(node);
  unitNodes.clear();
  for (const node of cityNodes.values()) scene.remove(node.group);
  cityNodes.clear();
  for (const g of lightNodes.values()) scene.remove(g);
  lightNodes.clear();
  clearBorders(true);
  // Laufende Animationen beenden, damit wartende Promises nicht hängen.
  const pending = tweens;
  tweens = [];
  for (const tw of pending) {
    try { tw.resolve?.(); } catch (e) { /* Knoten bereits entfernt */ }
  }
}

// --- Gebietsgrenzen --------------------------------------------------------------
// Jedes Feld eines Stammes bekommt an Kanten zu fremdem oder freiem Land einen
// Streifen in der Stammesfarbe (wie die Grenze auf einer Karte). Gezeigt wird,
// was der Betrachter kennt: erkundete Felder, Städte aus dem Gedächtnis.
// Wechselt Land den Besitzer (Eroberung, neue Stadt, Grenzerweiterung), rollt
// die neue Grenze von der Stadt aus wellenförmig auf.
const BORDER_W = 0.085;
let borderGroup = null;
let borderOwners = null;
let borderSig = '';

function clearBorders(forget = false) {
  if (borderGroup) {
    scene.remove(borderGroup);
    borderGroup.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
    borderGroup = null;
  }
  borderSig = '';
  if (forget) borderOwners = null;
}

// Besitzer je Feld, so wie der Betrachter die Städte kennt.
function knownOwners(state, cityViews) {
  const own = new Map();
  for (const c of state.cities) {
    const v = cityViews.get(hk(c.q, c.r));
    if (!v || !v.owner) continue;
    own.set(hk(c.q, c.r), v.owner);
    for (const [q, r] of territory(c)) if (tileCity(state, q, r) === c) own.set(hk(q, r), v.owner);
  }
  return own;
}

// Viereck entlang der Kante in Richtung d, BORDER_W breit nach innen.
function pushEdge(pos, x, y, z, d) {
  const p = toWorld(DIRS[d][0], DIRS[d][1]);
  const a = Math.atan2(p.z, p.x);
  const k = (HEX_A - BORDER_W) / HEX_A;
  const R = HEX_R * 0.99;
  const c1 = [Math.cos(a - Math.PI / 6) * R, Math.sin(a - Math.PI / 6) * R];
  const c2 = [Math.cos(a + Math.PI / 6) * R, Math.sin(a + Math.PI / 6) * R];
  const o1 = [x + c1[0], z + c1[1]], o2 = [x + c2[0], z + c2[1]];
  const i1 = [x + c1[0] * k, z + c1[1] * k], i2 = [x + c2[0] * k, z + c2[1] * k];
  pos.push(o1[0], y, o1[1], i1[0], y, i1[1], o2[0], y, o2[1]);
  pos.push(o2[0], y, o2[1], i1[0], y, i1[1], i2[0], y, i2[1]);
}

function borderMesh(pos, color) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 }));
  m.renderOrder = 2;
  return m;
}

function syncBorders(state, cityViews) {
  const own = knownOwners(state, cityViews);
  const shown = [];
  for (const [key, o] of own) { const t = tiles.get(key); if (t && t.seen) shown.push(key + '=' + o); }
  const sig = shown.sort().join(';');
  if (sig === borderSig) return;
  const prev = borderOwners;
  clearBorders();
  borderSig = sig;
  borderOwners = own;
  borderGroup = new THREE.Group();
  scene.add(borderGroup);
  // Neu gewonnenes Land: Mittelpunkt der Welle ist die Stadt, deren Land wechselt.
  const changed = new Set();
  if (prev) for (const [key, o] of own) if (prev.get(key) !== o) changed.add(key);
  const origins = state.cities.filter(c => changed.has(hk(c.q, c.r)));
  const batch = new Map();
  let maxDelay = 0;
  const fresh = [];
  for (const [key, o] of own) {
    const t = tiles.get(key);
    if (!t || !t.seen) continue;
    const [q, r] = key.split(',').map(Number);
    const p = toWorld(q, r);
    const y = t.top + 0.012;
    const edges = [];
    for (let d = 0; d < 6; d++) {
      const nq = q + DIRS[d][0], nr = r + DIRS[d][1];
      if (own.get(hk(nq, nr)) !== o) edges.push(d);
    }
    if (!edges.length) continue;
    if (changed.has(key)) {
      const pos = [];
      for (const d of edges) pushEdge(pos, 0, 0, 0, d);
      const m = borderMesh(pos, ownerColor(o));
      m.position.set(p.x, y, p.z);
      const dist = origins.length ? Math.min(...origins.map(c => hexDistance(c.q, c.r, q, r))) : 0;
      const delay = dist * 110;
      maxDelay = Math.max(maxDelay, delay);
      m.scale.set(0.01, 1, 0.01);
      m.material.opacity = 0;
      borderGroup.add(m);
      fresh.push({ m, delay });
    } else {
      if (!batch.has(o)) batch.set(o, []);
      const pos = batch.get(o);
      for (const d of edges) pushEdge(pos, p.x, y, p.z, d);
    }
  }
  for (const [o, pos] of batch) borderGroup.add(borderMesh(pos, ownerColor(o)));
  if (fresh.length) {
    const grow = 420;
    const total = maxDelay + grow;
    const group = borderGroup;
    addTween({
      dur: total,
      update: (t, raw) => {
        if (group !== borderGroup) return;
        const ms = raw * total;
        for (const f of fresh) {
          const k = Math.max(0, Math.min(1, (ms - f.delay) / grow));
          const e = 1 - Math.pow(1 - k, 3);
          // Leicht überschwingen, dann einrasten.
          const s = k <= 0 ? 0.01 : e * (1 + 0.12 * Math.sin(k * Math.PI));
          f.m.scale.set(s, 1, s);
          f.m.material.opacity = 0.9 * e;
        }
      }
    });
  }
}

let boardSignature = null;
// Karte beim nächsten syncBoard komplett neu aufbauen (z. B. nach Admin-Änderungen
// an Rohstoffen, die die Signatur nicht erfasst).
export function invalidateBoard() {
  boardSignature = null;
}

function terrainSignature(state) {
  return MAP_W + 'x' + MAP_H + ':' + state.terrain.join('|');
}

function hexTop(key) {
  const t = tiles.get(key);
  return t ? t.top : 0.5;
}

// Standhöhe einer Einheit: Landeinheiten (und Luft) stehen auf dem Brückendeck,
// Schiffe fahren darunter durch.
const BRIDGE_DECK = 0.635;
function unitTop(key, type) {
  const t = tiles.get(key);
  if (t && t.bridgeNode && !hasAbility(type, 'water')) return Math.max(t.top, BRIDGE_DECK);
  if (t && t.bridgeNode) return hexTop(key) - 0.07;
  return hexTop(key);
}

function exploredSet(state, viewer) {
  if (!viewer || !state.explored || !state.explored[viewer]) return null;
  return new Set(state.explored[viewer]);
}

function makeHpSprite() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const texture = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: texture, transparent: true, depthTest: false, depthWrite: false
  }));
  sprite.scale.set(0.6, 0.3, 1);
  sprite.renderOrder = 20;
  sprite.userData = { canvas, texture };
  return sprite;
}

// Lebensanzeige als Plakette in Teamfarbe. Die Schrift wird je nach
// Helligkeit schwarz oder weiß, ein dunkler Rand hebt sie auch auf grünem
// Gelände ab. Gold = Veteran, Rot = kaum noch Leben.
function luminance(c) {
  const r = (c >> 16 & 255) / 255, g = (c >> 8 & 255) / 255, b = (c & 255) / 255;
  const lin = v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function drawHp(sprite, hp, vet = false, color = 0x18181b) {
  const { canvas, texture } = sprite.userData;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 128, 64);
  const x = vet ? 10 : 22, w = vet ? 108 : 84;
  roundRect(ctx, x, 8, w, 48, 14);
  ctx.fillStyle = cssColor(color);
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = hp <= 3 ? '#dc2626' : vet ? '#facc15' : 'rgba(9,9,11,0.9)';
  ctx.stroke();
  const light = luminance(color) > 0.35;
  ctx.font = 'bold 34px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 4;
  ctx.strokeStyle = light ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.55)';
  const text = String(hp);
  const tx = vet ? 76 : 64;
  ctx.strokeText(text, tx, 33);
  ctx.fillStyle = light ? '#09090b' : '#ffffff';
  ctx.fillText(text, tx, 33);
  // Veteranen: gezeichneter Stern statt Schriftzeichen.
  if (vet) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 5, rad = i % 2 ? 6.5 : 15;
      ctx.lineTo(36 + Math.cos(a) * rad, 32 + Math.sin(a) * rad);
    }
    ctx.closePath();
    ctx.fillStyle = '#facc15';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(9,9,11,0.8)';
    ctx.stroke();
    ctx.fill();
  }
  texture.needsUpdate = true;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function cityKey(city, look = null) {
  return [city.owner, city.pop, city.wall, city.park, city.workshop, city.isCapital, look ? look.banner + look.decor : ''].join('|');
}

// Aussehen (Kosmetik) des Besitzers aus dem Spielstand.
function lookFor(state, owner) {
  return (owner && state.looks && state.looks[owner]) || null;
}

function placeCityNode(state, city) {
  const key = hk(city.q, city.r);
  const existing = cityNodes.get(key);
  const look = lookFor(state, city.owner);
  if (existing && existing.sig === cityKey(city, look)) return;
  // Wachstum oder Besitzerwechsel: neue Stadt kurz „aufploppen“ lassen.
  const changed = existing && (existing.pop !== city.pop || existing.owner !== city.owner);
  if (existing) {
    scene.remove(existing.group);
    cityNodes.delete(key);
  }
  const group = buildCity(city, city.owner ? ownerColor(city.owner) : 0xb9bdc6, look);
  const p = toWorld(city.q, city.r);
  group.position.set(p.x, hexTop(key), p.z);
  scene.add(group);
  if (changed) {
    group.scale.setScalar(0.7);
    addTween({ dur: 520, ease: easeOutBack, update: t => group.scale.setScalar(0.7 + 0.3 * t) });
  }
  cityNodes.set(key, { group, owner: city.owner, pop: city.pop, sig: cityKey(city, look) });
}

function placeUnitNode(state, unit) {
  const color = ownerColor(unit.owner);
  const look = lookFor(state, unit.owner);
  const group = unitBody(unit.type, color, passengerOf(unit), look && look.plume);
  const p = toWorld(unit.q, unit.r);
  const key = hk(unit.q, unit.r);
  group.position.set(p.x, unitTop(key, unit.type), p.z);
  const sprite = makeHpSprite();
  drawHp(sprite, unit.hp, !!unit.vet, color);
  sprite.position.y = hasAbility(unit.type, 'air') ? 1.6 : 0.95;
  group.add(sprite);
  group.rotation.y = DEFAULT_FACING;
  scene.add(group);
  const bt = tiles.get(key);
  const node = { plume: look && look.plume, underBridge: !!(bt && bt.bridgeNode && hasAbility(unit.type, 'water')), group, sprite, hp: unit.hp, vet: !!unit.vet, type: unit.type, passenger: passengerOf(unit), acted: spent(unit), owner: unit.owner, dying: false, baseColor: color };
  unitNodes.set(unit.id, node);
  if (node.acted) {
    for (const m of node.group.userData.teamMats) m.color.multiplyScalar(0.55);
  }
  group.scale.set(0.01, 0.01, 0.01);
  node.busyUntil = performance.now() + 260;
  addTween({
    dur: 200,
    update: t => group.scale.setScalar(Math.max(t, 0.01)),
    ease: easeOutBack
  });
  return node;
}

// Modelle blicken in +x. Startblick schräg zur Kamera hin.
const DEFAULT_FACING = -Math.PI / 3;
const facingTo = (dx, dz) => Math.atan2(-dz, dx);

// Einheit (über eine kurze Drehung auf kürzestem Weg) in Richtung dx/dz drehen.
function turnNode(node, dx, dz, dur = 140) {
  if (Math.abs(dx) + Math.abs(dz) < 1e-4) return;
  const g = node.group;
  const from = g.rotation.y;
  let to = facingTo(dx, dz);
  while (to - from > Math.PI) to -= Math.PI * 2;
  while (to - from < -Math.PI) to += Math.PI * 2;
  addTween({ dur, ease: easeOut, update: t => { g.rotation.y = from + (to - from) * t; } });
}

function disposeUnitNode(node) {
  scene.remove(node.group);
  node.sprite.userData.texture?.dispose();
  node.sprite.material.dispose();
  for (const m of node.group.userData.teamMats) m.dispose();
}

function removeUnitNode(id, node) {
  disposeUnitNode(node);
  // Nur den eigenen Eintrag löschen: Unter derselben Kennung kann inzwischen
  // ein neuer Knoten stehen (sterbende Einheit, deren Kennung wieder auftaucht).
  if (unitNodes.get(id) === node) unitNodes.delete(id);
}

function easeOut(t) { return 1 - Math.pow(1 - t, 3); }
function easeInOut(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }

// Weg für die nächste Bewegung einer Einheit (von der Spielsteuerung gesetzt).
const movePaths = new Map();
export function setMovePath(unitId, path) {
  if (path && path.length) movePaths.set(unitId, path);
}
function easeOutBack(t) { const c = 1.7; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); }

// Kamerawackeln nach dem Trauma-Modell: Stärke = Trauma², klingt schnell ab,
// Verlauf aus überlagerten Sinuswellen (ruhiger als reiner Zufall). Wirkt nur
// beim Zeichnen, die Kamerasteuerung merkt davon nichts.
const shakeOffset = new THREE.Vector3();
function applyShake(now, dt) {
  if (trauma <= 0) return false;
  trauma = Math.max(0, trauma - dt * 1.7);
  const k = trauma * trauma * 0.16;
  const t = now / 1000;
  shakeOffset.set(
    k * (Math.sin(t * 47) + 0.5 * Math.sin(t * 83 + 1.3)),
    k * 0.6 * (Math.sin(t * 59 + 2.1) + 0.5 * Math.sin(t * 97)),
    k * (Math.sin(t * 53 + 0.7) + 0.5 * Math.sin(t * 89 + 2.9))
  );
  camera.position.add(shakeOffset);
  camera.updateMatrixWorld();
  return true;
}

/** Kamera kurz wackeln lassen (0 bis 1, addiert sich, höchstens 1). */
export function shake(amount) {
  if (!shakeOn || !initialized) return;
  trauma = Math.min(1, trauma + amount);
  lastActive = performance.now();
}

export function setShake(on) {
  shakeOn = !!on;
  if (!shakeOn) trauma = 0;
  try { localStorage.setItem(SHAKE_KEY, shakeOn ? '1' : '0'); } catch (e) { /* egal */ }
}

export function getShake() {
  return shakeOn;
}

/** Tempo der Animationen: 1 normal, kleiner = schneller (für KI-Züge). */
export function setTimeScale(k) {
  timeScale = Math.max(0.2, Math.min(1, k));
}

export function getTimeScale() {
  return timeScale;
}

const scaled = ms => ms * timeScale;

// Hitstop: alle laufenden Animationen kurz anhalten.
function freeze(ms) {
  freezeUntil = Math.max(freezeUntil, performance.now() + ms * timeScale);
}

// Kleine Splitter, Staub oder Rauch: Würfelchen fliegen auseinander, fallen
// und schrumpfen. Materialien werden je Farbe geteilt.
const burstMats = new Map();
function burstMat(color) {
  if (!burstMats.has(color)) burstMats.set(color, new THREE.MeshLambertMaterial({ color, flatShading: true }));
  return burstMats.get(color);
}
function burst(pos, { colors = [0xd6d3d1], n = 10, out = 1, up = 1.4, size = 0.06, dur = 650, gravity = 3, rise = 0 } = {}) {
  if (!initialized) return;
  const group = new THREE.Group();
  group.position.copy(pos);
  const parts = [];
  if (gfx === 'low') n = Math.ceil(n / 2);
  const g = geo('burst', () => new THREE.BoxGeometry(1, 1, 1));
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(g, burstMat(colors[i % colors.length]));
    const a = Math.random() * Math.PI * 2, o = out * (0.4 + Math.random() * 0.6);
    m.userData.v = new THREE.Vector3(Math.cos(a) * o, up * (0.5 + Math.random() * 0.5) + rise, Math.sin(a) * o);
    m.userData.s = size * (0.6 + Math.random() * 0.8);
    m.userData.spin = (Math.random() - 0.5) * 14;
    m.scale.setScalar(m.userData.s);
    group.add(m);
    parts.push(m);
  }
  scene.add(group);
  effects.push({
    start: performance.now(), dur: scaled(dur),
    update: t => {
      for (const m of parts) {
        const v = m.userData.v;
        m.position.set(v.x * t, Math.max(-0.05, v.y * t - gravity * t * t), v.z * t);
        m.rotation.x = m.rotation.z = t * m.userData.spin;
        m.scale.setScalar(Math.max(0.001, m.userData.s * (1 - t * t)));
      }
      if (t >= 1) scene.remove(group);
    }
  });
}

/** Staubwolke über einem Feld (Eroberung, Einsturz). */
export function dust(q, r, big = false) {
  if (!initialized) return;
  burst(worldOf(q, r).add(new THREE.Vector3(0, 0.15, 0)), { colors: [0xa8a29e, 0xd6d3d1, 0x78716c], n: big ? 22 : 10, out: big ? 1.3 : 0.7, up: 0.5, rise: 0.4, size: big ? 0.13 : 0.08, gravity: 0.2, dur: big ? 1100 : 700 });
}

function addTween(tw) {
  tw.dur = scaled(tw.dur);
  tw.start = performance.now();
  tw.t = 0;
  tweens.push(tw);
}

function stepTweens(now) {
  const frameMs = lastTweenStep ? now - lastTweenStep : 0;
  lastTweenStep = now;
  if (!tweens.length) return;
  // Während des Hitstops laufen die Animationen nicht weiter.
  if (now < freezeUntil) {
    for (const tw of tweens) tw.start += frameMs;
    return;
  }
  const keep = [];
  for (const tw of tweens) {
    // Der Bildzeitstempel kann knapp vor dem Start liegen: nie negativ.
    const raw = Math.max(0, Math.min((now - tw.start) / tw.dur, 1));
    tw.t = tw.ease ? tw.ease(raw) : raw;
    tw.update(tw.t, raw);
    if (raw < 1) keep.push(tw);
    else if (tw.resolve) tw.resolve();
  }
  tweens = keep;
}

function stepEffects(now) {
  for (const node of unitNodes.values()) {
    const flashing = node.flashUntil && now < node.flashUntil;
    for (const m of node.group.userData.teamMats) m.emissive.setHex(flashing ? 0x802020 : 0x000000);
  }
  if (effects.length) {
    const keep = [];
    for (const e of effects) {
      const raw = Math.min((now - e.start) / e.dur, 1);
      e.update(raw);
      if (raw < 1) keep.push(e);
      else {
        if (e.sprite) {
          e.sprite.parent?.remove(e.sprite);
          e.sprite.material.map?.dispose();
          e.sprite.material.dispose();
        }
      }
    }
    effects = keep;
  }
}

let contextLost = false;
let lastSync = null;
const reported = new Set();
function reportOnce(e) {
  const k = String(e && e.message);
  if (reported.has(k)) return;
  reported.add(k);
  console.warn('Darstellung:', e);
}

export function syncBoard(state, viewer = null) {
  forceFrame = true;
  lastActive = performance.now();
  if (!initialized) return Promise.resolve();
  lastSync = { state, viewer };
  shadowDirty = true;
  // Kartengröße immer passend zum Stand (z. B. direkt nach einem neuen Spiel).
  if (state.terrain && state.mapW && state.mapH && (state.mapW !== MAP_W || state.mapH !== MAP_H)) useMap(state);
  colorMap = {};
  for (const p of state.players || []) colorMap[p] = playerColor(state, p);
  const sig = terrainSignature(state);
  if (sig !== boardSignature) {
    clearBoard();
    buildTiles(state);
    buildFog();
    boardSignature = sig;
  }
  const explored = exploredSet(state, viewer);
  const visible = explored ? visibleKeys(state, viewer) : null;
  for (const [key, t] of tiles) {
    const imp = state.improvements ? state.improvements[key] : null;
    syncImprovement(t, imp, imp ? tileEnv(state, key, imp) : {});
    syncRuin(t, state.ruins && state.ruins[key]);
    syncBridge(t, state.bridges ? state.bridges[key] : null);
    syncRoad(state, key, t);
    const seen = !explored || explored.has(key);
    t.seen = seen;
    t.lit = !visible || visible.has(key);
    t.mesh.material = !seen ? (fogClear.has(key) ? fogTargetMat : fogTileMat) : t.lit ? t.baseMat : dimMatFor(t.terrain);
    flattenUnseen(t);
    if (t.decor) for (const d of t.decor) d.visible = seen;
  }
  syncLighthouses(state, viewer);
  // Städte so zeigen, wie der Betrachter sie kennt (live oder aus dem Gedächtnis).
  const cityViews = new Map();
  for (const c of state.cities) {
    const view = cityView(state, viewer, c);
    cityViews.set(hk(c.q, c.r), view);
    if (view) placeCityNode(state, view);
  }
  syncBorders(state, cityViews);

  const alive = new Set();
  const promises = [];
  for (const u of state.units) {
    alive.add(u.id);
    let node = unitNodes.get(u.id);
    // Ein-/Ausschiffen wechselt den Typ: Modell neu aufbauen. Ein noch
    // sterbender Knoten (Kennung taucht nach Laden/Rücksprung wieder auf)
    // würde am Ende seiner Animation entfernt – ebenfalls neu aufbauen.
    const lk = lookFor(state, u.owner);
    if (node && (node.dying || node.type !== u.type ||node.passenger !== passengerOf(u) || node.plume !== (lk && lk.plume))) {
      removeUnitNode(u.id, node);
      node = null;
    }
    if (!node) {
      node = placeUnitNode(state, u);
      continue;
    }
    // Bekehrte Einheiten (Gedankenbeuger) wechseln den Besitzer.
    if (node.owner !== u.owner) {
      node.owner = u.owner;
      node.baseColor = ownerColor(u.owner);
      node.acted = null;
      node.hp = null;
    }
    if (node.hp !== u.hp || node.vet !== !!u.vet) {
      node.hp = u.hp;
      node.vet = !!u.vet;
      drawHp(node.sprite, u.hp, node.vet, node.baseColor);
    }
    if (node.acted !== spent(u)) {
      node.acted = spent(u);
      const f = node.acted ? 0.55 : 1;
      for (const m of node.group.userData.teamMats) {
        m.color.setHex(node.baseColor).multiplyScalar(f);
      }
    }
    const target = new THREE.Vector3();
    const p = toWorld(u.q, u.r);
    target.set(p.x, unitTop(hk(u.q, u.r), u.type), p.z);
    const bt = tiles.get(hk(u.q, u.r));
    node.underBridge = !!(bt && bt.bridgeNode && hasAbility(u.type, 'water'));
    const pos = node.group.position;
    if (pos.distanceToSquared(target) > 0.0004 && !node.moving) {
      node.moving = true;
      const from = pos.clone();
      // Mit bekanntem Weg Feld für Feld laufen, sonst direkt springen.
      const path = movePaths.get(u.id);
      movePaths.delete(u.id);
      const pts = [from];
      if (path && path.length > 1) {
        for (const [q, r] of path.slice(0, -1)) {
          const w = toWorld(q, r);
          pts.push(new THREE.Vector3(w.x, unitTop(hk(q, r), u.type), w.z));
        }
      }
      pts.push(target);
      const n = pts.length - 1;
      const air = hasAbility(u.type, 'air'), water = hasAbility(u.type, 'water');
      let seg = -1;
      promises.push(new Promise(resolve => {
        addTween({
          dur: n > 1 ? 190 * n : 320,
          ease: n > 1 ? (t => t) : easeOut,
          update: t => {
            const f = Math.max(0, Math.min(t, 1)) * n;
            const i = Math.max(0, Math.min(Math.floor(f), n - 1));
            const k = n > 1 ? easeInOut(f - i) : f - i;
            if (i !== seg) { seg = i; turnNode(node, pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z, 110); }
            pos.lerpVectors(pts[i], pts[i + 1], k);
            // Landeinheiten hüpfen je Schritt, Schiffe schaukeln, Ballone gleiten.
            const hop = air ? 0.04 : water ? 0.03 : (n > 1 ? 0.12 : 0.45 * (1 - t * 0.3));
            pos.y += Math.sin(Math.PI * k) * hop;
          },
          resolve: () => {
            node.moving = false;
            // Landen: kurz stauchen und zurückfedern, bei Landeinheiten etwas Staub.
            if (!air && !water) {
              const g = node.group;
              node.busyUntil = performance.now() + 240;
              addTween({ dur: 220, update: t => { if (!node.dying) { const k = Math.sin(Math.PI * t) * (1 - t); g.scale.set(1 + 0.22 * k, 1 - 0.3 * k, 1 + 0.22 * k); } }, resolve: () => { if (!node.dying) g.scale.setScalar(1); } });
              burst(pos.clone(), { colors: [0xa8a29e, 0xd6d3d1], n: 5, out: 0.5, up: 0.5, size: 0.05, gravity: 1.2, dur: 420 });
            }
            resolve(undefined);
          }
        });
      }));
    }
  }
  for (const u of state.units) {
    const node = unitNodes.get(u.id);
    if (!node) continue;
    // Fremde Einheiten nur zeigen, solange sie gerade in Sichtweite sind –
    // entdecktes, aber nicht beobachtetes Land verrät keine Truppen.
    const seen = !explored || u.owner === viewer || isVisible(state, viewer, u.q, u.r);
    node.group.visible = !!seen;
  }
  for (const c of state.cities) {
    const node = cityNodes.get(hk(c.q, c.r));
    if (!node) continue;
    node.group.visible = !!cityViews.get(hk(c.q, c.r));
  }
  for (const [id, node] of unitNodes) {
    if (alive.has(id) || node.dying) continue;
    node.dying = true;
    const g = node.group;
    const y0 = g.position.y;
    addTween({
      dur: DIE_DUR,
      // Erst umkippen, dann versinken.
      update: t => {
        const tip = Math.min(1, t / 0.55);
        g.rotation.x = 1.45 * tip * tip;
        if (t > 0.55) {
          const k = (t - 0.55) / 0.45;
          g.scale.setScalar(Math.max(1 - k, 0.01));
          g.position.y = y0 - 0.25 * k;
        }
      },
      resolve: () => removeUnitNode(id, node)
    });
  }
  return Promise.all(promises);
}

function floatText(worldPos, text, color) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.font = 'bold 44px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 8;
  ctx.strokeStyle = 'rgba(8,10,14,0.85)';
  ctx.strokeText(text, 64, 32);
  ctx.fillStyle = color;
  ctx.fillText(text, 64, 32);
  const texture = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
  sprite.scale.set(0.75, 0.375, 1);
  sprite.position.copy(worldPos).add(new THREE.Vector3(0, 0.9, 0));
  sprite.renderOrder = 30;
  scene.add(sprite);
  effects.push({
    sprite, start: performance.now(), dur: 950,
    update: t => {
      sprite.position.y = worldPos.y + 0.9 + t * 0.9;
      sprite.material.opacity = 1 - Math.max(0, t - 0.4) / 0.6;
    }
  });
}

// Kleines Feuerwerk über einem Feld (Eroberung, Wachstum, Monument).
export function celebrate(q, r, color = 0xfacc15, big = false) {
  if (!initialized) return;
  const p = worldOf(q, r);
  const group = new THREE.Group();
  group.position.copy(p).add(new THREE.Vector3(0, 0.6, 0));
  const n = big ? 34 : 18;
  const colors = [color, 0xffffff, 0xfde68a];
  const parts = [];
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(geo('confetti', () => new THREE.BoxGeometry(0.07, 0.07, 0.07)),
      new THREE.MeshBasicMaterial({ color: colors[i % colors.length], transparent: true }));
    const a = Math.random() * Math.PI * 2, up = 1.6 + Math.random() * (big ? 2.2 : 1.2), out = 0.6 + Math.random() * (big ? 1.4 : 0.8);
    m.userData.v = new THREE.Vector3(Math.cos(a) * out, up, Math.sin(a) * out);
    group.add(m);
    parts.push(m);
  }
  scene.add(group);
  effects.push({
    start: performance.now(), dur: big ? 1400 : 1000,
    update: t => {
      for (const m of parts) {
        m.position.set(m.userData.v.x * t, m.userData.v.y * t - 2.2 * t * t, m.userData.v.z * t);
        m.rotation.x = m.rotation.y = t * 9;
        m.material.opacity = 1 - Math.max(0, t - 0.5) * 2;
      }
      if (t >= 1) { scene.remove(group); for (const m of parts) m.material.dispose(); }
    }
  });
}

export function floatAt(q, r, text, color = '#facc15') {
  if (!initialized) return;
  floatText(worldOf(q, r), text, color);
}

function nodePos(id) {
  const n = unitNodes.get(id);
  return n ? n.group.position.clone() : new THREE.Vector3();
}

// Geschoss je Angreifer: Pfeil, Bolzen, Stein, Brandtopf.
const RANGED = new Set(['archer', 'crossbow', 'catapult', 'ship', 'battleship', 'airship', 'fireballoon']);
function projectileMesh(type) {
  const g = new THREE.Group();
  if (type === 'catapult') {
    g.add(new THREE.Mesh(geo('pjStone', () => new THREE.IcosahedronGeometry(0.07, 0)), mat(0x9b9b94)));
  } else if (type === 'fireballoon') {
    g.add(new THREE.Mesh(geo('pjPot', () => new THREE.IcosahedronGeometry(0.06, 0)), mat(0xb45309)));
    const fire = new THREE.Mesh(geo('pjFire', () => new THREE.ConeGeometry(0.04, 0.1, 5)), flameMat);
    fire.position.y = 0.07;
    g.add(fire);
  } else {
    const shaft = new THREE.Mesh(geo('pjShaft', () => new THREE.BoxGeometry(0.3, 0.015, 0.015)), mat(0x5c3d22));
    g.add(shaft);
    const tip = new THREE.Mesh(geo('pjTip', () => new THREE.ConeGeometry(0.022, 0.06, 4)), mat(0xd9dee5));
    tip.rotation.z = -Math.PI / 2;
    tip.position.x = 0.17;
    g.add(tip);
  }
  return g;
}

// Ein Schlag von `from` auf `to`: Geschoss oder Ausfallschritt, danach Treffer.
function strike(fromId, toId, dmg, color) {
  const a = unitNodes.get(fromId), d = unitNodes.get(toId);
  const impact = () => {
    freeze(70);
    if (d) {
      burst(d.group.position.clone().add(new THREE.Vector3(0, 0.35, 0)), { colors: [0xf5f5f4, d.baseColor, 0x9ca3af], n: 9, out: 0.9, up: 1.2, size: 0.05, dur: 520 });
      d.flashUntil = performance.now() + 280;
      // Rückstoß vom Angreifer weg und zurück.
      if (a && !d.moving) {
        const dp = d.group.position, base = dp.clone();
        const away = new THREE.Vector3(dp.x - a.group.position.x, 0, dp.z - a.group.position.z).normalize().multiplyScalar(0.14);
        addTween({ dur: 220, update: t => { if (!d.moving && !d.dying) dp.copy(base).addScaledVector(away, Math.sin(Math.PI * t)); } });
        // Leicht stauchen beim Treffer.
        const g = d.group;
        d.busyUntil = performance.now() + 220;
        addTween({ dur: 200, update: t => { if (!d.dying) { const k = Math.sin(Math.PI * t); g.scale.set(1 + 0.12 * k, 1 - 0.16 * k, 1 + 0.12 * k); } }, resolve: () => { if (!d.dying) g.scale.setScalar(1); } });
      }
    }
    floatText(nodePos(toId), '-' + dmg, color);
  };
  if (!a || !d) { impact(); return 0; }
  const ap = a.group.position, dp = d.group.position;
  turnNode(a, dp.x - ap.x, dp.z - ap.z);
  const dist = Math.hypot(dp.x - ap.x, dp.z - ap.z);
  if (RANGED.has(a.type) && (dist > 1.9 || a.type === 'fireballoon' || a.type === 'airship')) {
    const pj = projectileMesh(a.type);
    const from = ap.clone().add(new THREE.Vector3(0, hasAbility(a.type, 'air') ? 0.75 : 0.4, 0));
    const to = dp.clone().add(new THREE.Vector3(0, 0.3, 0));
    const peak = a.type === 'fireballoon' ? 0 : 0.5 + dist * 0.18;
    // Ausholen: kurz zurücklehnen, dann abschießen.
    const abase = ap.clone();
    const back = new THREE.Vector3(ap.x - dp.x, 0, ap.z - dp.z).normalize().multiplyScalar(0.08);
    addTween({ dur: 160, update: t => { if (!a.moving) ap.copy(abase).addScaledVector(back, Math.sin(Math.PI * t)); } });
    scene.add(pj);
    const dur = 300 + dist * 40;
    addTween({
      dur,
      update: t => {
        pj.position.lerpVectors(from, to, t);
        pj.position.y += Math.sin(Math.PI * t) * peak;
        // Spitze zeigt in Flugrichtung (Ableitung der Bahn).
        const vy = (to.y - from.y) + Math.cos(Math.PI * t) * Math.PI * peak;
        pj.rotation.y = -Math.atan2(to.z - from.z, to.x - from.x);
        pj.rotation.z = Math.atan2(vy, dist);
      },
      resolve: () => { scene.remove(pj); impact(); }
    });
    return scaled(dur);
  }
  // Nahkampf: ausholen (kurz zurück), dann Ausfallschritt zum Ziel und zurück.
  const base = ap.clone();
  const dir = new THREE.Vector3(dp.x - ap.x, 0, dp.z - ap.z).normalize().multiplyScalar(0.28);
  addTween({
    dur: 380,
    update: t => {
      if (a.moving) return;
      // 0–0,3: zurücklehnen; 0,3–1: vorschnellen und zurück.
      const k = t < 0.3 ? -0.3 * Math.sin(Math.PI * t / 0.6) : Math.sin(Math.PI * (t - 0.3) / 0.7);
      ap.copy(base).addScaledVector(dir, k);
    }
  });
  setTimeout(impact, scaled(240));
  return scaled(250);
}

export function playCombat(events) {
  if (!initialized) return Promise.resolve();
  const hit = events.find(ev => ev.kind === 'damage');
  const back = events.find(ev => ev.kind === 'retaliate');
  if (!hit && !back) return Promise.resolve();
  const d = hit ? unitNodes.get(hit.to) : null;
  const a = hit ? unitNodes.get(hit.from) : null;
  if (a && d) turnNode(d, a.group.position.x - d.group.position.x, a.group.position.z - d.group.position.z);
  const t1 = hit ? strike(hit.from, hit.to, hit.dmg, '#ff8080') : 0;
  let total = t1 + scaled(420);
  // Ein Kill wackelt die Kamera leicht, die Eroberung (main.js) stärker.
  const kills = events.filter(ev => ev.kind === 'kill');
  for (const ev of kills) {
    // Fällt der Verteidiger, sofort beim Einschlag; fällt der Angreifer, erst nach dem Gegenschlag.
    const victim = ev.unit && unitNodes.get(ev.unit.id);
    const when = hit && ev.unit && ev.unit.id === hit.to ? t1 : t1 + scaled(330 + 250);
    setTimeout(() => {
      shake(0.38);
      if (victim) burst(victim.group.position.clone().add(new THREE.Vector3(0, 0.1, 0)), { colors: [0xa8a29e, 0xd6d3d1, victim.baseColor], n: 14, out: 0.8, up: 0.6, rise: 0.3, size: 0.08, gravity: 0.6, dur: 900 });
    }, when);
  }
  // Brandsatz: Flammen springen auf die Nachbarn des Ziels über.
  const splash = events.filter(ev => ev.kind === 'splash');
  if (splash.length) {
    setTimeout(() => {
      for (const ev of splash) {
        const n = unitNodes.get(ev.to);
        if (n) n.flashUntil = performance.now() + 280;
        floatText(nodePos(ev.to), '-' + ev.dmg, '#ff8a1f');
      }
    }, t1 + scaled(140));
    total = Math.max(total, t1 + scaled(560));
  }
  if (back) {
    const delay = t1 + scaled(330);
    setTimeout(() => strike(back.from, back.to, back.dmg, '#ffd24d'), delay);
    total = delay + scaled(600);
  }
  return new Promise(resolve => setTimeout(resolve, total));
}

const HL = {
  move: { color: 0xffffff, opacity: 0.34 },
  attack: { color: 0xff4d4d, opacity: 0.5 },
  city: { color: 0xffe14d, opacity: 0.34 },
  bridge: { color: 0x60a5fa, opacity: 0.45 },
  target: { color: 0xfacc15, opacity: 0.7 },
  // Reichweite gegnerischer Einheiten und Gefahrenkarte.
  threat: { color: 0xf97316, opacity: 0.3 },
  reach: { color: 0xfdba74, opacity: 0.22 }
};

const discGeo = () => geo('disc', () => new THREE.CylinderGeometry(0.8, 0.8, 0.07, 6));
const discMats = new Map();
function discMat(kind) {
  if (!discMats.has(kind)) {
    const { color, opacity } = HL[kind];
    discMats.set(kind, new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, depthWrite: false, fog: false
    }));
  }
  return discMats.get(kind);
}

export function setHighlights({ selected = null, move = null, attack = null, city = null, bridge = null, target = null, threat = null, reach = null } = {}) {
  if (!initialized) return;
  while (highlightGroup.children.length) highlightGroup.remove(highlightGroup.children[0]);
  selectedMesh = null;

  const addDisc = (q, r, kind, dy = 0.05) => {
    const t = tiles.get(hk(q, r));
    if (!t) return;
    const m = new THREE.Mesh(discGeo(), discMat(kind));
    const p = toWorld(q, r);
    m.position.set(p.x, t.top + dy, p.z);
    m.renderOrder = 13; // nach dem Nebel zeichnen – Zielfelder bleiben sichtbar
    highlightGroup.add(m);
    // Gefahr und gegnerische Reichweite lichten den Nebel nicht.
    if (kind !== 'city' && kind !== 'threat' && kind !== 'reach') clear.add(hk(q, r));
  };
  const clear = new Set();

  if (threat) for (const k of threat) { const [q, r] = k.split(',').map(Number); addDisc(q, r, 'threat', 0.035); }
  if (reach) for (const k of reach) { const [q, r] = k.split(',').map(Number); addDisc(q, r, 'reach', 0.04); }
  if (selected) {
    const [q, r] = selected.split(',').map(Number);
    addDisc(q, r, 'city', 0.045);
    selectedMesh = highlightGroup.children[highlightGroup.children.length - 1];
  }
  if (move) for (const k of move.keys()) { const [q, r] = k.split(',').map(Number); addDisc(q, r, 'move'); }
  if (attack) for (const u of attack) addDisc(u.q, u.r, 'attack');
  if (city) addDisc(city.q, city.r, 'city');
  if (bridge) for (const [q, r] of bridge) addDisc(q, r, 'bridge');
  targetMesh = null;
  if (target) {
    const [q, r] = target.split(',').map(Number);
    addDisc(q, r, 'target', 0.07);
    targetMesh = highlightGroup.children[highlightGroup.children.length - 1];
  }
  fogClear = clear;
  applyFogClear();
}

// Zum Feld schwenken. Drehung und Neigung bleiben erhalten; `close` zoomt
// näher heran.
export function cameraTo(q, r, close = false) {
  if (!initialized) return;
  const p = toWorld(q, r);
  const fromT = controls.target.clone();
  const toT = new THREE.Vector3(p.x, 0, p.z);
  const fromP = camera.position.clone();
  const off = fromP.clone().sub(fromT);
  let dist = close ? 14 : 26;
  // Hochformat (iPad/Handy hochkant): weiter weg, damit genug Breite sichtbar ist.
  if (camera.aspect < 1) dist *= 1 + (1 - camera.aspect) * 0.9;
  off.setLength(dist);
  const toP = toT.clone().add(off);
  addTween({
    dur: 450,
    ease: easeOut,
    update: t => {
      controls.target.lerpVectors(fromT, toT, t);
      camera.position.lerpVectors(fromP, toP, t);
    }
  });
}

// Kamera um das Blickziel drehen (Winkel in Bogenmaß) bzw. neigen.
function orbit(dTheta, dPhi, dur = 260) {
  const t = controls.target.clone();
  const sph = new THREE.Spherical().setFromVector3(camera.position.clone().sub(t));
  const from = { theta: sph.theta, phi: sph.phi };
  const to = {
    theta: sph.theta + dTheta,
    phi: THREE.MathUtils.clamp(sph.phi + dPhi, controls.minPolarAngle, controls.maxPolarAngle)
  };
  addTween({
    dur, ease: easeOut,
    update: k => {
      const s2 = new THREE.Spherical(sph.radius, from.phi + (to.phi - from.phi) * k, from.theta + (to.theta - from.theta) * k);
      camera.position.copy(t).add(new THREE.Vector3().setFromSpherical(s2));
      camera.lookAt(t);
    }
  });
}

// Kamera in Blickrichtung verschieben (Pfeiltasten): dx nach rechts, dz nach vorn.
export function panCamera(dx, dz) {
  if (!initialized) return;
  const fwd = controls.target.clone().sub(camera.position).setY(0).normalize();
  const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
  const step = right.multiplyScalar(dx * 3).add(fwd.multiplyScalar(dz * 3));
  const fromT = controls.target.clone(), fromP = camera.position.clone();
  addTween({
    dur: 180, ease: easeOut,
    update: k => {
      controls.target.copy(fromT).addScaledVector(step, k);
      camera.position.copy(fromP).addScaledVector(step, k);
    }
  });
}

// Näher heran (factor < 1) oder weiter weg (factor > 1), in den Zoomgrenzen.
export function zoomCamera(factor) {
  if (!initialized) return;
  const off = camera.position.clone().sub(controls.target);
  const len = THREE.MathUtils.clamp(off.length() * factor, controls.minDistance || 4, controls.maxDistance || 80);
  const from = camera.position.clone(), to = controls.target.clone().add(off.setLength(len));
  addTween({ dur: 180, ease: easeOut, update: k => camera.position.lerpVectors(from, to, k) });
}

export function rotateCamera(steps) { if (initialized) orbit(steps * Math.PI / 4, 0); }
export function tiltCamera(steps) { if (initialized) orbit(0, steps * 0.18); }

// Zurück zur Standardansicht (Norden oben, mittlere Neigung).
export function resetCamera() {
  if (!initialized) return;
  const sph = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
  const want = new THREE.Spherical().setFromVector3(new THREE.Vector3(-2, 19, 17));
  let dTheta = want.theta - sph.theta;
  while (dTheta > Math.PI) dTheta -= Math.PI * 2;
  while (dTheta < -Math.PI) dTheta += Math.PI * 2;
  orbit(dTheta, want.phi - sph.phi, 380);
}

function worldOf(q, r) {
  const p = toWorld(q, r);
  return new THREE.Vector3(p.x, hexTop(hk(q, r)), p.z);
}

export function project(q, r) {
  if (!initialized) return null;
  const v = worldOf(q, r);
  v.y += 0.3;
  v.project(camera);
  const rect = canvasEl().getBoundingClientRect();
  return {
    x: rect.left + (v.x * 0.5 + 0.5) * rect.width,
    y: rect.top + (-v.y * 0.5 + 0.5) * rect.height
  };
}

// --- 3D-Ansicht im Bau-Fenster ---------------------------------------------------
// Ein zweiter, kleiner Renderer zeigt dieselbe Szene mit eigener Kamera auf das
// Stadtgebiet. Ziehen dreht um die Stadt, Rad/zwei Finger zoomen, Antippen
// wählt ein Feld (Raycast auf die Feld-Kacheln).
let cityCam = null;
// Ein einziger Renderer für das Bau-Fenster, der bei jedem Öffnen wieder
// benutzt wird (sonst bliebe pro Öffnen ein WebGL-Kontext im Speicher und alle
// Shader würden neu übersetzt). Seine Leinwand ersetzt die übergebene.
let cityRenderer = null;

function cityRendererFor(placeholder) {
  if (!cityRenderer || cityRenderer.pbLost) {
    try { cityRenderer = new THREE.WebGLRenderer({ antialias: true }); } catch (e) { cityRenderer = null; return null; }
    const r2 = cityRenderer;
    r2.domElement.addEventListener('webglcontextlost', e => { e.preventDefault(); r2.pbLost = true; });
  }
  const c = cityRenderer.domElement;
  if (placeholder !== c) {
    c.className = placeholder.className;
    for (const a of ['aria-hidden', 'aria-label', 'role']) {
      if (placeholder.hasAttribute(a)) c.setAttribute(a, placeholder.getAttribute(a)); else c.removeAttribute(a);
    }
    placeholder.replaceWith(c);
  }
  return cityRenderer;
}

export function openCityView(canvas, q, r, radius = 1, onMove = null) {
  if (!initialized) return false;
  closeCityView();
  const r2 = cityRendererFor(canvas);
  if (!r2) return false;
  canvas = r2.domElement;
  r2.setPixelRatio(maxPixelRatio());
  const cam = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
  const marks = new THREE.Group();
  marks.visible = false;
  scene.add(marks);
  const c = toWorld(q, r);
  cityCam = { renderer: r2, camera: cam, canvas, marks, cx: c.x, cz: c.z, yaw: 0, dist: 5.2 + radius * 3.4, min: 4, max: 9 + radius * 5, onMove, dirty: true, raf: 0, drag: null, pointers: new Map() };
  const cv = cityCam;
  const place = () => {
    const tilt = 0.95;
    cam.position.set(cv.cx + Math.sin(cv.yaw) * Math.cos(tilt) * cv.dist, Math.sin(tilt) * cv.dist + 0.4, cv.cz + Math.cos(cv.yaw) * Math.cos(tilt) * cv.dist);
    cam.lookAt(cv.cx, 0.45, cv.cz);
    cam.updateMatrixWorld();
  };
  const size = () => {
    const w = canvas.clientWidth || 400, h = canvas.clientHeight || 300;
    r2.setSize(w, h, false);
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    cv.dirty = true;
  };
  cv.size = size;
  size();
  place();
  // Ziehen dreht, zwei Finger zoomen, Rad zoomt; kurzer Tipp = Feld wählen.
  canvas.addEventListener('pointerdown', cv.down = e => {
    canvas.setPointerCapture(e.pointerId);
    cv.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    cv.moved = 0;
    if (cv.pointers.size === 2) { const [a, b] = [...cv.pointers.values()]; cv.pinch = Math.hypot(a.x - b.x, a.y - b.y); }
  });
  canvas.addEventListener('pointermove', cv.move = e => {
    const p = cv.pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    cv.moved += Math.abs(dx) + Math.abs(dy);
    if (cv.pointers.size === 1) cv.yaw -= dx * 0.008;
    else if (cv.pointers.size === 2) {
      const [a, b] = [...cv.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (cv.pinch) cv.dist = THREE.MathUtils.clamp(cv.dist * cv.pinch / d, cv.min, cv.max);
      cv.pinch = d;
    }
    place(); cv.dirty = true;
  });
  const up = e => { cv.pointers.delete(e.pointerId); if (cv.pointers.size < 2) cv.pinch = 0; };
  canvas.addEventListener('pointerup', cv.up = up);
  canvas.addEventListener('pointercancel', cv.cancel = up);
  canvas.addEventListener('wheel', cv.wheel = e => {
    e.preventDefault();
    cv.dist = THREE.MathUtils.clamp(cv.dist * (e.deltaY < 0 ? 0.9 : 1.1), cv.min, cv.max);
    place(); cv.dirty = true;
  }, { passive: false });
  cv.ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(size) : null;
  if (cv.ro) cv.ro.observe(canvas);
  const frame = () => {
    if (cityCam !== cv) return;
    cv.raf = requestAnimationFrame(frame);
    // Markierte Felder pulsieren leicht; sonst nur neu zeichnen, wenn sich etwas bewegt.
    const t = performance.now();
    for (const m of marks.children) if (m.userData.pulse) m.material.opacity = 0.55 + Math.sin(t / 260) * 0.3;
    const hidden = [highlightGroup, idleGroup];
    const was = hidden.map(o => o.visible);
    hidden.forEach(o => { o.visible = false; });
    marks.visible = true;
    try { r2.render(scene, cam); } catch (e) { reportOnce(e); }
    marks.visible = false;
    hidden.forEach((o, i) => { o.visible = was[i]; });
    if (cv.dirty) { cv.dirty = false; if (cv.onMove) cv.onMove(); }
  };
  frame();
  return true;
}

export function closeCityView() {
  const cv = cityCam;
  if (!cv) return;
  cityCam = null;
  cancelAnimationFrame(cv.raf);
  if (cv.ro) cv.ro.disconnect();
  const c = cv.canvas;
  c.removeEventListener('pointerdown', cv.down);
  c.removeEventListener('pointermove', cv.move);
  c.removeEventListener('pointerup', cv.up);
  c.removeEventListener('pointercancel', cv.cancel);
  c.removeEventListener('wheel', cv.wheel);
  scene.remove(cv.marks);
  for (const m of cv.marks.children) m.material.dispose();
  // Renderer bleibt für das nächste Öffnen erhalten; das Hauptbild gleich neu zeichnen.
  forceFrame = true;
}

// War die letzte Berührung ein Tipp (kein Ziehen)? Dann das Feld darunter.
export function cityViewPick(clientX, clientY) {
  const cv = cityCam;
  if (!cv || cv.moved > 8) return null;
  const rect = cv.canvas.getBoundingClientRect();
  const v = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(v, cv.camera);
  const hit = raycaster.intersectObjects(tileMeshes, false)[0];
  return hit ? hit.object.userData.hex : null;
}

// Bildschirmposition (in der Ansicht) über einem Feld; null, wenn hinter der Kamera.
export function cityViewProject(q, r, lift = 0.55) {
  const cv = cityCam;
  if (!cv) return null;
  const p = toWorld(q, r);
  const v = new THREE.Vector3(p.x, hexTop(hk(q, r)) + lift, p.z).project(cv.camera);
  if (v.z > 1) return null;
  return { x: (v.x * 0.5 + 0.5) * cv.canvas.clientWidth, y: (-v.y * 0.5 + 0.5) * cv.canvas.clientHeight };
}

// Ringe auf Feldern: gewählt (Grün), jetzt bebaubar (Bernstein), Nutznießer der Vorschau.
export function setCityViewMarks({ sel = null, can = [], gain = [] } = {}) {
  const cv = cityCam;
  if (!cv) return;
  for (const m of cv.marks.children) m.material.dispose();
  cv.marks.clear();
  const ring = geo('cvRing', () => new THREE.RingGeometry(0.66, 0.84, 6).rotateX(-Math.PI / 2).rotateY(Math.PI / 6));
  const add = (key, color, pulse) => {
    const [q, r] = key.split(',').map(Number);
    const m = new THREE.Mesh(ring, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }));
    const p = toWorld(q, r);
    m.position.set(p.x, hexTop(key) + 0.04, p.z);
    m.renderOrder = 20;
    m.userData.pulse = pulse;
    cv.marks.add(m);
  };
  for (const k of can) if (k !== sel) add(k, 0xf59e0b, false);
  for (const k of gain) if (k !== sel) add(k, 0x4ade80, true);
  if (sel) add(sel, 0xffffff, true);
  cv.dirty = true;
}

// Foto der ganzen Welt von schräg oben (ohne Nebel, ohne Markierungen) für das
// Ergebnisbild. Gibt eine 2D-Canvas zurück oder null ohne WebGL.
export function snapshotMap(state, w = 1720, h = 1000) {
  if (!initialized) return null;
  syncBoard(state, null);
  // Nebel sofort (nicht animiert) entfernen.
  if (fog) { for (const c of fog.cells) c.level = c.t.seen ? 0 : 1; paintFog(); }
  const b = mapBounds();
  const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
  const tilt = 1.15; // ~66° über dem Horizont: steil, damit die Karte das Bild füllt
  cam.position.set(cx, Math.sin(tilt) * 120, cz + Math.cos(tilt) * 120);
  cam.lookAt(cx, 0, cz);
  cam.updateMatrixWorld();
  // Kartenecken (mit etwas Höhe für Berge und Städte) in Kamerakoordinaten.
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const x of [b.minX - 1, b.maxX + 1]) for (const z of [b.minZ - 1, b.maxZ + 1]) for (const y of [0, 1.2]) {
    const v = new THREE.Vector3(x, y, z).applyMatrix4(cam.matrixWorldInverse);
    x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
  }
  // Auf das Bildformat erweitern.
  let fw = x1 - x0, fh = y1 - y0;
  if (fw / fh < w / h) { const d = fh * w / h - fw; x0 -= d / 2; x1 += d / 2; } else { const d = fw * h / w - fh; y0 -= d / 2; y1 += d / 2; }
  Object.assign(cam, { left: x0, right: x1, top: y1, bottom: y0 });
  cam.updateProjectionMatrix();

  const hidden = [highlightGroup, idleGroup];
  for (const node of unitNodes.values()) hidden.push(node.sprite);
  const was = hidden.map(o => o.visible);
  hidden.forEach(o => { o.visible = false; });
  const oldFog = scene.fog, oldRatio = renderer.getPixelRatio();
  const oldSize = renderer.getSize(new THREE.Vector2());
  scene.fog = null;
  renderer.setPixelRatio(1);
  renderer.setSize(w, h, false);
  renderer.shadowMap.needsUpdate = true;
  renderer.render(scene, cam);
  const out = document.createElement('canvas');
  out.width = w; out.height = h;
  // Gleich nach dem Rendern kopieren, solange der Zeichenpuffer noch gilt.
  out.getContext('2d').drawImage(renderer.domElement, 0, 0, w, h);
  scene.fog = oldFog;
  renderer.setPixelRatio(oldRatio);
  renderer.setSize(oldSize.x, oldSize.y, false);
  hidden.forEach((o, i) => { o.visible = was[i]; });
  renderer.render(scene, camera);
  return out;
}

// Kamerastand fürs Tutorial: Blickpunkt, Abstand, Drehung; `moving` während
// einer Kamerafahrt.
export function cameraState() {
  if (!initialized) return null;
  const off = camera.position.clone().sub(controls.target);
  return { x: controls.target.x, z: controls.target.z, dist: off.length(), az: Math.atan2(off.x, off.z), moving: tweens.length > 0 };
}

// Nur für Tests/Entwicklung: Kamera direkt setzen (Konsole: __pb.cam(...)).
export function debugCamera(x = 15, y = 3.2, z = 17.5, tx = 15, tz = 12) {
  if (!initialized) return;
  controls.target.set(tx, 0.5, tz);
  camera.position.set(x, y, z);
  controls.update();
}


