# Technik

**Deutsch** · [English](Technical-Overview)

Poly Battle ist reines HTML, CSS und JavaScript (ES-Module) ohne Build-Schritt für die Entwicklung. Die 3D-Ansicht nutzt [Three.js](https://threejs.org/) 0.160 über eine Importmap (die Datei liegt unter `vendor/` im Repository, kein CDN nötig); der Online-Modus nutzt [Supabase](https://supabase.com/).

## Starten

```bash
npm install          # einmalig: Playwright, ESLint und TypeScript
npm run serve        # statischer Server auf http://localhost:8080
npm run lint         # ESLint (eslint.config.js)
npm run typecheck    # Typprüfung über JSDoc und // @ts-check (tsconfig.json, types/)
npm test             # Logiktests
npm run coverage     # Logiktests mit Testabdeckung (c8, Bericht in coverage/index.html)
npm run test:browser # das echte Spiel in Chromium: Menü, Stadt, Einheit, Forschung, Übersicht, Kampf, Zufallstest
npm run wiki         # Datenseiten des Wikis neu erzeugen (Englisch und Deutsch)
npm run screenshots  # Screenshots unter docs/ neu aufnehmen (docs/*.png)
```

## Aufbau

| Datei | Aufgabe |
|---|---|
| `index.html` | Einstieg, Importmap, alle Dialoge |
| `sw.js` | Service Worker: Spiel offline verfügbar |
| `vendor/` | Three.js und supabase-js als Dateien |
| `css/style.css` | Gestaltung |
| `js/config.js` | Spieldaten und Balancing: Einheiten, Stämme, Technologien, Gebäude |
| `js/hex.js` | Hex-Koordinaten (axial) |
| `js/rules.js` | Spielregeln als reine Funktionen auf dem Spielstand |
| `js/ai.js` | KI: `botStep` wählt einen Schritt, `applyStep` führt ihn aus |
| `js/render.js` | Three.js-Szene: Gelände, Einheiten, Städte, Animationen; zweiter kleiner Renderer für die 3D-Ansicht im Bau-Fenster |
| `js/model-units.js`, `js/model-buildings.js`, `js/model-kit.js` | 3D-Modelle der Einheiten, Gebäude und Städte sowie der gemeinsame Baukasten (Geometrie- und Material-Cache, Farben, Grundformen) |
| `js/ui.js` | Kärtchen oben, Schild am Objekt und Werkzeugreihe, Bau-Fenster, Forschung, Rundenbericht, Menüs |
| `js/main.js` | Verkabelung: Eingaben, Zugablauf, KI-Schleife, Speichern |
| `js/net.js` | Online-Partien, Profile und Bestenliste über Supabase |
| `js/actionlog.js` | Zugprotokoll der Tages- und Wochen-Herausforderung; damit wird die Partie zur Punkteprüfung nachgespielt |
| `js/save.js` | Lokaler Spielstand mit Plausibilitätsprüfung |
| `js/profile.js` | Profil, Stufen, Erfolge, Aussehen, Tages-/Wochen-Herausforderung |
| `js/campaign.js` | Kampagnen-Missionen |
| `js/admin.js`, `js/admin-panel.js` | Admin-/Kreativ-Panel zum Testen (Passwort, online nur im eigenen Zug) |
| `js/tutorial.js` | die fünf Tutorial-Lektionen |
| `js/names.js` | Namensprüfung beim Tippen; dieselbe Wortliste läuft auf dem Server (`pb_check_name`) |
| `js/share.js` | Ergebnisbild zum Teilen |
| `js/sound.js` | Soundeffekte (Web Audio) |
| `js/i18n.js`, `js/lang/en.js` | Sprachen: Deutsch ist die Grundsprache, `en.js` ordnet jedem deutschen Text den englischen zu; `startDom()` übersetzt die Seite und alles, was später dazukommt |
| `test/logic.test.js` | Tests für Regeln, KI, Spielstand, Profil |
| `scripts/gen-wiki.mjs` | erzeugt die Datenseiten dieses Wikis auf Englisch (`docs/wiki/`) und Deutsch (`docs/wiki/de/`); englische Texte für die Spieldaten in `scripts/wiki-en.json` |
| `scripts/screenshots.mjs` | nimmt die Screenshots unter `docs/` im echten Spiel auf |
| `scripts/verify-scores.mjs` | spielt eingereichte Herausforderungen aus dem Zugprotokoll nach und trägt die nachgerechnete Punktzahl ein (`.github/workflows/verify-scores.yml`, alle 10 Minuten) |
| `scripts/set-admin-password.mjs` | gibt die SQL-Anweisung für ein neues Admin-Passwort aus (`npm run admin-passwort -- "…"`); der Prüfwert steht nur in der Datenbank |
| `supabase/migrations/` | Datenbank-Schema und Server-Funktionen |
| `build-dist.py` | kopiert vor jedem Deploy die öffentlichen Dateien nach `dist/` |
| `wrangler.jsonc`, `_headers` | Konfiguration für Cloudflare Workers, Sicherheits- und Cache-Header |

## Oberfläche

Angelehnt an Mini Metro: Die Karte bleibt frei, die Bedienung liegt in schwebenden Kärtchen an den Rändern, Informationen zu Stadt und Einheit als Schild am Objekt, Aktionen als Werkzeugreihe unten. Gestaltung: schlicht und eckig, eine Schrift (Systemschrift), Hauptfarbe Waldgrün, Sterne bernsteinfarben, Sechsecke nur als Marker und Abzeichen. Alle Farben liegen als CSS-Variablen in `css/style.css`, einmal hell und einmal dunkel.

Das Spiel ist auf Deutsch geschrieben: Alle Texte im Code und in `index.html` sind deutsch, ebenso die Code-Kommentare. Spielende sehen Deutsch oder Englisch: Ohne Wahl im Menü (Spieleinstellungen, Sprache) entscheidet die Browsersprache (Deutsch bei `de…`, sonst Englisch). Tests laufen mit der Browsersprache `de-DE`. Die Datenschutzseite gibt es zweimal: `datenschutz.html` (maßgeblich) und `privacy.html` (englische Übersetzung); beide zusammen ändern. `js/lang/en.js` enthält die englischen Texte, Schlüssel ist jeweils der deutsche Text. Die Platzhalter `{n}`, `{m}`, `{k}`, `{x}`, `{y}` passen auf Zahlen, alle anderen (`{a}`, `{b}` …) auf beliebigen Text, der selbst wieder übersetzt wird. Schlüssel mit HTML übersetzen ganze Absätze (etwa die Anleitung). `js/i18n.js` übersetzt Textknoten und die Attribute `title`, `placeholder` und `aria-label`; Elemente mit `data-no-i18n` bleiben unverändert. Wo ein Satz aus Stücken mit HTML dazwischen entsteht, nutzt der Code `t('…', { … })` mit dem ganzen Satz. Die Sprache ändert nie Regeln, KI oder Spielstände. Neuer deutscher Text im Spiel braucht einen Eintrag in `en.js`: `npm test` prüft `index.html` und die Spieldaten, `PB_LANG=en npm run test:ui` listet noch deutsche Texte in `ui-audit-fehlende-texte.json`.

## Grundsätze

- **Regeln sind rein.** `rules.js` kennt weder DOM noch Three.js; alles, was den Spielstand ändert, steht dort und ist testbar.
- **Der Spielstand ist ein JSON-Objekt.** Er wird lokal gespeichert, online übertragen und beim Laden mit `validState` geprüft.
- **Nichts darf das Spiel lahmlegen.** Beschädigte Spielstände oder Profile dürfen das Spiel nie lahmlegen; Fehler in der KI oder in Nebeneffekten der Darstellung werden abgefangen.

## 3D-Modelle

Es gibt keine Modelldateien. `js/model-units.js` (Einheiten), `js/model-buildings.js` (Gebäude und Städte) und `js/render.js` (Rohstoffe, Landmarken, Wege, Brücken) bauen alles aus Three.js-Grundformen (`box`, `cyl`, `cone`, `ico`) mit flach schattierten Lambert-Materialien:

- `unitBody(type, color)` baut jeden Einheitentyp. Personen entstehen mit `person()`: Beine, Rumpf, Kopf und zwei Arme, deren Hand-Gruppen aufrecht bleiben, damit dort angehängte Waffen in der Hand sitzen.
- `buildingNode(type)`, `improvementNode(type)`, `resourceNode(type)` und die Knoten für Ruinen, Lager, Leuchttürme, Wege und Brücken bauen den Rest der Karte.
- Geometrien werden nach ihren Maßen zwischengespeichert (`geo()`), unveränderliche Materialien pro Farbe geteilt (`mat()`). Nur Teile in Teamfarbe bekommen ein eigenes Material, so häufen sich keine Grafikdaten an, wenn Einheiten entstehen und verschwinden.
- Die Schattenkarte wird bei Bewegung in jedem Bild neu berechnet, sonst in jedem vierten. Ist die Karte 1,5 Sekunden ruhig, zeichnet sie nur jedes zweite Bild, und gar nicht, solange ein bildschirmfüllendes Menü sie verdeckt. Auf Handys ist die Pixeldichte auf 1,5 begrenzt.
- Entzieht der Browser den WebGL-Kontext, hört das Zeichnen auf, und das Spielfeld wird nach der Rückgabe aus dem letzten Stand neu aufgebaut.

Neue Modelle sollen zum Low-Poly-Mittelalter passen: wenige Grundformen, flache Farben, keine Texturen.

## Deploy

Das Spiel läuft über Cloudflare Workers (statische Assets) unter [poly.jorven.de](https://poly.jorven.de/). Jeder Push auf `main` geht automatisch live. Vor jedem Deploy führt Cloudflare `python3 build-dist.py` aus; das Skript kopiert nur die öffentlichen Dateien (`index.html`, `datenschutz.html`, `sw.js`, `manifest.webmanifest`, `_headers`, `css/`, `js/`, `icons/`, `vendor/`) nach `dist/`. `wrangler.jsonc` bindet den Worker an `poly.jorven.de` und schaltet die `*.workers.dev`-Adresse und Vorschau-URLs ab. `_headers` setzt die Content Security Policy und die Cache-Zeiten. Skripte dürfen nur von der Seite selbst kommen: Es gibt kein `'unsafe-inline'`, einziges Inline-Skript ist die Importmap, erlaubt über ihren SHA-256-Hash in `_headers` und im CSP-Meta-Tag von `index.html` (`npm test` prüft beides). Weitere Skripte kommen als Datei nach `js/`, wie `js/theme-init.js` und `js/boot-check.js`.

Der Service Worker (`sw.js`) fragt zuerst das Netz, ein neuer Deploy ist also beim nächsten Laden aktiv, sobald der einstündige Browser-Cache für `css/`, `js/` und `vendor/` (aus `_headers`) abgelaufen ist; die gemerkte Kopie gilt nur ohne Verbindung. Neue Spieldateien gehören in die Liste `CORE` in `sw.js`, damit sie schon beim ersten Besuch gemerkt werden und nicht erst, wenn sie einmal geladen wurden.

Datenbank-Migrationen gehören nicht zum Deploy des Spiels. Sie werden getrennt in Supabase eingespielt.

## Online-Server

Alle Tabellen sind für Clients gesperrt (Row Level Security ohne Freigaben). Gelesen und geschrieben wird nur über Datenbank-Funktionen, die Eingaben prüfen:

- Partien: `create_match`, `join_match`, `save_match` – nur wer mitspielt und am Zug ist, darf speichern.
- Profile und Bestenliste: `pb_claim_name`, `pb_my_profile`, `pb_save_profile`, `pb_submit_score`, `pb_leaderboard` – Namen werden geprüft; Punkte der Herausforderungen zählen erst, nachdem `scripts/verify-scores.mjs` die Partie aus dem Zugprotokoll nachgespielt hat.

Spieler-Kennungen liegen nur als SHA-256-Prüfsumme in der Datenbank. Der Server rechnet die Spielregeln nicht nach, prüft beim Speichern aber, ob der neue Stand überhaupt möglich ist (`pb_check_plausible`): Runde, Technologien, Sterne, Einheiten, Städte und Sieg im Vergleich zum gespeicherten Stand, mit großzügigen Grenzen. Testpartien aus dem Admin-Panel sind davon ausgenommen und für alle Mitspieler sichtbar markiert.

## Datenschutz und Grenzen

Die Datenbank speichert Spielstände, Namen, Profildaten und Punkte, aber keine E-Mail-Adressen und keine Konten. Spieler-Kennungen liegen nur als SHA-256-Prüfsumme vor. Die Datenschutzerklärung für Spieler steht in [datenschutz.html](https://github.com/hjorven/Poly-battle-web/blob/main/datenschutz.html) (im Spielmenü verlinkt), die englische Übersetzung in [privacy.html](https://github.com/hjorven/Poly-battle-web/blob/main/privacy.html).

`save_match` prüft außerdem die Zugfolge (nächster Spieler, Runde, Rundenlimit, Sieg nach Punkten erst am Limit) und dass Städte, Einheiten, Technologien und Sterne von Stämmen, die gerade nicht gezogen haben, sich nur so ändern, wie es die Regeln erlauben. Was der ziehende Spieler mit seinen eigenen Einheiten macht, rechnet der Server nicht nach. Der Nebel gilt in Online-Partien nur in der Anzeige: Mitspieler bekommen den ganzen Spielstand und könnten ihn über die Browser-Konsole lesen.

Mengenbremsen: je Netz 20 neue Partien und 60 Bestenlisten-Einreichungen pro Stunde, je Spieler 20 laufende Partien, je Profil 3 Einreichungen gleichzeitig in Prüfung, Zugprotokoll bis 96 KB. Dasselbe Protokoll zählt je Herausforderung nur einmal.

Speicherfristen (die Datenbank räumt bei jeder neuen Partie, Einreichung und Namenswahl auf, siehe `pb_cleanup`): Online-Partien 30 Tage nach dem letzten Zug (ohne Mitspieler 7 Tage), Einreichungen mit Zugprotokoll 30 Tage, Bestenlisten-Einträge 90 Tage, Profile 365 Tage nach der letzten Änderung (ohne Fortschritt 180 Tage), gesalzene IP-Prüfsummen 1 Tag.

## Tests

`npm test` prüft Regeln, Kampf, KI-Partien, Spielstand, Profil und Admin-Werkzeuge, inklusive eines Zufalls-Tests (Fuzzing) der Regeln. `npm run test:browser` spielt das echte Spiel in Chromium durch. `npm run coverage` misst, welche Zeilen und Zweige der Logikdateien die Tests erreichen (Einstellungen und Mindestwerte in `.c8rc.json`); GitHub zeigt die Tabelle in der Zusammenfassung jedes Laufs und hebt den vollständigen Bericht als Artefakt `testabdeckung` auf. GitHub führt Logik-, Browser- und Datenbank-Tests bei jedem Pull Request und jedem Push auf `main` aus (`.github/workflows/tests.yml`). Oberflächenänderungen sollten zusätzlich im Browser auf PC und Tablet ausprobiert werden.

## Wiki und Dokumentation

Das Wiki liegt als Markdown unter `docs/wiki/` im Repository: Englisch ist die Hauptsprache, die deutschen Seiten stehen unter `docs/wiki/de/`. Bei jedem Push auf `main` überträgt `.github/workflows/wiki.yml` den Ordner ins GitHub-Wiki. README und CONTRIBUTING gibt es ebenfalls auf Englisch (`README.md`, `CONTRIBUTING.md`) und Deutsch (`README.de.md`, `CONTRIBUTING.de.md`). Wer Text auf einer Seite ändert, ändert ihn in beiden Sprachen.
