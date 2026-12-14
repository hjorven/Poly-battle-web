// Service Worker: Poly Battle auch ohne Verbindung spielbar (gegen KI,
// Hotseat, Kampagne). Erst das Netz fragen, damit nach jedem Update sofort
// die neue Version läuft; nur wenn das Netz fehlt, die gemerkte Kopie nehmen.
// Online-Partien und Bestenliste (Supabase) laufen nie über den Cache.

const CACHE = 'pb-v13';
const CORE = [
  './', 'index.html', 'datenschutz.html', 'privacy.html', 'css/style.css',
  'js/main.js', 'js/ui.js', 'js/render.js', 'js/model-kit.js', 'js/model-units.js', 'js/model-buildings.js', 'js/rules.js', 'js/ai.js', 'js/config.js', 'js/hex.js',
  'js/net.js', 'js/save.js', 'js/profile.js', 'js/campaign.js', 'js/tutorial.js', 'js/share.js', 'js/sound.js', 'js/music.js',
  'js/admin.js', 'js/admin-panel.js', 'js/actionlog.js', 'js/names.js', 'js/theme-init.js', 'js/boot-check.js', 'js/i18n.js', 'js/lang/en.js',
  'vendor/three/three.module.min.js', 'vendor/three/addons/controls/OrbitControls.js',
  'vendor/supabase/supabase.js',
  'manifest.webmanifest', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'
];

self.addEventListener('install', event => {
  // Fehlt eine Datei, trotzdem installieren: der Rest wird beim Spielen gemerkt.
  event.waitUntil(caches.open(CACHE).then(c => Promise.all(CORE.map(u => c.add(u).catch(() => null)))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(fetch(req).then(res => {
    // Umgeleitete Antworten nicht merken: offline als Seitenaufruf ausgeliefert,
    // lehnt der Browser sie ab. Voller Speicher darf den Abruf nicht stören.
    if (res.ok && !res.redirected) {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
    }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true })
    .then(hit => hit || (req.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});

// Push "Du bist am Zug" (vom Server über die Edge Function pb-push). Gleiches
// Kennzeichen wie die Mitteilung der offenen Seite: ersetzt statt doppelt.
self.addEventListener('push', event => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = {}; }
  const title = typeof d.title === 'string' ? d.title : 'Poly Battle';
  event.waitUntil(self.registration.showNotification(title, {
    body: typeof d.body === 'string' ? d.body : '',
    tag: typeof d.tag === 'string' ? d.tag : 'pb-turn',
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    data: { url: typeof d.url === 'string' && d.url.startsWith('/') ? d.url : '/' }
  }));
});

// Antippen: offenes Spiel nach vorn holen und die Partie öffnen, sonst neu öffnen.
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL(event.notification.data && event.notification.data.url || '/', self.registration.scope).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) {
      if (new URL(c.url).origin === self.location.origin && 'focus' in c) {
        c.postMessage({ type: 'pb-open', url });
        return c.focus();
      }
    }
    return self.clients.openWindow(url);
  }));
});
