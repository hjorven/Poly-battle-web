// @ts-check
// Baukasten für die 3D-Modelle: geteilte Geometrien, Materialien, Farben
// und Grundformen. Genutzt von render.js, model-units.js und model-buildings.js.

import * as THREE from 'three';

export const geoCache = new Map();
export function geo(key, make) {
  if (!geoCache.has(key)) geoCache.set(key, make());
  return geoCache.get(key);
}

// Unveränderliche Materialien werden geteilt (sonst entsteht pro Einheit,
// Stadt und Kachel ein neues Material, das nie freigegeben wird).
// Teamfarben werden pro Einheit verändert und nutzen deshalb freshMat().
export const matCache = new Map();
export function mat(color) {
  if (!matCache.has(color)) matCache.set(color, freshMat(color));
  return matCache.get(color);
}

export function freshMat(color) {
  return new THREE.MeshLambertMaterial({ color, flatShading: true });
}

// Unbeleuchtete Teile (Flammen, Glut, Bodenschatten, Lichtkegel) teilen sich
// ebenfalls ihr Material: Einheiten, Gebäude und Geschosse werden oft entfernt,
// eigene Materialien dort würden nie freigegeben.
export const flameMat = new THREE.MeshBasicMaterial({ color: 0xff8a1f });
export const burnerMat = new THREE.MeshBasicMaterial({ color: 0xffa53d });
export const airShadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22, depthWrite: false });

// Farben und Grundformen der Modelle (Geometrien werden geteilt).
export const SKIN = 0xe8c39a, DARK = 0x3f3f46, WOOD = 0x8a5a33, WOOD_DARK = 0x5c3d22, STEEL = 0xd9dee5, IRON = 0x7d838c;
export const box = (w, h, d) => geo(`box${w}|${h}|${d}`, () => new THREE.BoxGeometry(w, h, d));
export const cyl = (rt, rb, h, seg = 6) => geo(`cyl${rt}|${rb}|${h}|${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg));
export const cone = (r, h, seg = 6) => geo(`cone${r}|${h}|${seg}`, () => new THREE.ConeGeometry(r, h, seg));
export const ico = r => geo(`ico${r}`, () => new THREE.IcosahedronGeometry(r, 0));
