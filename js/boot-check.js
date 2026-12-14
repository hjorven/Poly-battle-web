// @ts-check
// Hinweis, falls das Spiel nicht startet (Skript blockiert, Browser zu alt).
// Eigene Datei statt Inline-Skript (Content-Security-Policy ohne 'unsafe-inline').
// Lädt das Spiel nicht (Skript blockiert, Browser zu alt), statt einer
// toten Seite sagen, was los ist. main.js setzt pbBooted beim Start.
setTimeout(function () {
  if (window.pbBooted) return;
  var msg = 'Das Spiel konnte nicht geladen werden. Prüfe die Verbindung und lade die Seite neu.';
  var s = document.getElementById('status');
  if (s) s.textContent = msg;
  var b = document.createElement('div');
  b.className = 'boot-failed';
  b.setAttribute('role', 'alert');
  b.textContent = msg;
  document.body.appendChild(b);
}, 12000);
