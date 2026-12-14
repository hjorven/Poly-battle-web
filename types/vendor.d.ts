// Three.js liegt nur minifiziert in vendor/ (ohne Typen): für die Typprüfung
// gilt es als untypisiert (any), statt Typen aus dem minifizierten Code zu raten.
declare module 'three';
declare module 'three/addons/*';
