// @ts-check
// Vor dem ersten Zeichnen (klassisches Skript, synchron im <head>): Darstellung
// und Handy-Ansicht setzen, damit nichts aufblitzt. Eigene Datei statt
// Inline-Skript, damit die Content-Security-Policy ohne 'unsafe-inline' auskommt.
// Darstellung vor dem ersten Zeichnen setzen (kein Aufblitzen): System, Hell oder Dunkel.
try { var t = localStorage.getItem('pb_theme'); if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; } catch (e) { /* ohne Browserspeicher: Systemeinstellung */ }
// Handy-Ansicht: entscheidet das Gerät, nicht die Fensterbreite oder Drehung. So bleiben
// PC (auch im schmalen Fenster) und Tablet unverändert, ein Handy quer bleibt Handy.
// Erkennung: Handy-Browser laut Kennung oder Touch-Gerät mit kurzer Bildschirmseite unter 600 px.
// Wahl im Menü (pb_view: auto, phone, large) geht vor.
window.pbView = function (pref) {
  var phone;
  if (pref === 'phone') phone = true;
  else if (pref === 'large') phone = false;
  else {
    var ua = navigator.userAgent || '';
    var uaPhone = /iPhone|iPod|Windows Phone|IEMobile|Opera Mini/.test(ua) || (/Android/.test(ua) && /Mobile/.test(ua));
    var coarse = window.matchMedia && matchMedia('(pointer: coarse)').matches;
    var shortSide = Math.min(screen.width || 9999, screen.height || 9999);
    phone = uaPhone || (coarse && shortSide < 600);
  }
  document.documentElement.classList.toggle('phone', phone);
  return phone;
};
try { window.pbView(localStorage.getItem('pb_view') || 'auto'); } catch (e) { window.pbView('auto'); }
