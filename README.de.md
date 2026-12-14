<p align="center">
  <img src="docs/banner.svg" alt="Poly Battle: A turn-based strategy game on a hex map in low-poly 3D, inspired by Polytopia." width="100%">
</p>

<p align="center">
  <a href="https://poly.jorven.de/"><b>Spielen</b></a> ·
  <a href="https://jorven.de">jorven.de</a> ·
  <a href="#lokal-starten">Lokal starten</a>
</p>

Ein rundenbasiertes Strategiespiel auf einer Sechseck-Karte in Low-Poly-3D, angelehnt an Polytopia.

[English](README.md) · **Deutsch**

> **Hinweis:** Das Spiel gibt es auf Deutsch und Englisch. Es folgt der Sprache des Browsers; umstellen lässt es sich im Menü unter **Spieleinstellungen → Sprache**.

<p align="center">
  <img src="docs/hero.webp" alt="Gezeichnete Draufsicht auf eine Sechseck-Karte: in der Mitte eine Stadt, ihr Gebiet in Limettengrün umrandet, ringsum Felder, Wälder, Wasser und Minen" width="100%">
</p>

## Was im Spiel steckt

- 12 Stämme, jeder mit eigenem Start (Technologie, Einheiten oder Bonus-Sterne) und Besonderheit, 25 Einheiten an Land, auf See und in der Luft und 45 Technologien in einem Baum mit fünf Stufen.
- Gegen die KI, Hotseat an einem Gerät oder online per Link, mit 2 bis 5 Spielern.
- 13 Kampagnen-Missionen, ein Tutorial in fünf Lektionen sowie Tages- und Wochen-Herausforderung mit Bestenliste.
- Ein Tipp-Knopf, der zeigt, was die KI an deiner Stelle tun würde, und eine Wiederholung jeder Runde nach Spielende.
- Städte baust du in einer 3D-Ansicht des Stadtgebiets aus, die vorher zeigt, wie viele Sterne pro Runde ein Gebäude bringt.
- Ein Profil mit Stufen und 20 Erfolgen, das per Profil-Code auf ein anderes Gerät umzieht.
- Spielbar auf PC, Tablet und Handy, mit Maus, Tastatur oder Touch, ohne Konto.
- Das Spiel ist auf Deutsch und Englisch. Das [Wiki](https://github.com/hjorven/Poly-battle-web/wiki/Startseite) erklärt Regeln und Werte auf Deutsch und Englisch.

## Das Schwierige

Die 3D-Modelle. Das Spiel hat keine Modelldateien: Jede Einheit, jedes Gebäude und jede Landmarke wird in [`js/model-units.js`](js/model-units.js) und [`js/model-buildings.js`](js/model-buildings.js) zusammengesetzt, meist aus Three.js-Quadern, -Zylindern, -Kegeln und -Ikosaedern. Ein Ritter ist ein Pferd aus acht Quadern, ein Reiter, dessen Hände aufrecht bleiben, wie auch immer die Arme schwingen, damit Lanze und Schild richtig sitzen, und eine Satteldecke in Teamfarbe. `unitBody()` baut so jeden Einheitentyp. Schwierig war, eine Karte voller solcher Modelle auf Handys flüssig zu halten: Geometrien werden nach Maßen zwischengespeichert (`geo()`), Materialien pro Farbe geteilt (`mat()`), und die Schattenkarte wird nur bei Bewegung in jedem Bild neu berechnet, sonst in jedem vierten.

## Technik

- JavaScript als ES-Module, ohne Framework und ohne Bundler
- Three.js 0.160.0 für die 3D-Karte, unter `vendor/` im Repository
- Supabase (Postgres-Funktionen und Realtime) für Online-Partien, Profile und Bestenliste; lokale Spiele liegen im `localStorage`
- Cloudflare Workers (statische Assets) als Hosting unter poly.jorven.de, Deploy von `main`
- Node.js und Playwright für die Tests, GitHub Actions für CI und die Ergebnis-Prüfung

## Lokal starten

Voraussetzungen: Git, Node.js 22, Python 3 (oder ein anderer statischer Webserver)

```bash
git clone https://github.com/hjorven/Poly-battle-web.git
cd Poly-battle-web
npm install
npm run serve
```

Dann http://localhost:8080 öffnen.

Für die Entwicklung gibt es keinen Build-Schritt: Datei ändern, Seite neu laden. Spiele gegen die KI, Hotseat, Tutorial, Kampagne und Herausforderungen laufen offline. Online-Partien und Bestenliste nutzen das Supabase-Projekt aus `js/net.js`.

## Tests

```bash
npm test               # Regeln, Kampf, KI-Partien, Spielstände, Profil, Zufallstest der Regeln
npm run test:browser   # spielt das echte Spiel in Chromium
npm run test:db        # Server-Funktionen gegen ein lokales Postgres (siehe scripts/test-db.sh)
```

GitHub Actions führt alle drei bei jedem Pull Request und jedem Push auf `main` aus.

## Aufbau

```text
Poly-battle-web/
├── index.html             Einstieg, Importmap, Dialoge
├── css/style.css          helles und dunkles Design, Handy-Regeln unter html.phone
├── js/
│   ├── config.js          Spieldaten und Balancing (Einheiten, Stämme, Technologien)
│   ├── rules.js           Spielregeln als reine Funktionen auf dem Spielstand
│   ├── ai.js              KI-Gegner und Tipp-Knopf
│   ├── render.js          Three.js-Szene, Gelände, Animationen
│   ├── model-*.js         3D-Modelle von Einheiten, Gebäuden und Städten
│   ├── ui.js              Kärtchen, Schilder, Werkzeugreihe, Bau-Fenster, Menüs
│   ├── main.js            Eingabe, Zugablauf, Speichern
│   └── net.js             Online-Partien, Profile, Bestenliste
├── vendor/                Three.js und supabase-js
├── sw.js                  Service Worker für Offline-Spiel
├── supabase/migrations/   Datenbankschema und Server-Funktionen
├── scripts/               Wiki-Generator, Screenshots, Ergebnis-Prüfung
├── test/                  Logik-, Browser- und Datenbank-Tests
├── docs/wiki/             Wiki-Seiten (Englisch, Deutsch unter de/)
├── build-dist.py          kopiert vor jedem Deploy die öffentlichen Dateien nach dist/
└── wrangler.jsonc         Konfiguration für Cloudflare Workers
```

Die Wiki-Seite [Technik](https://github.com/hjorven/Poly-battle-web/wiki/Technik) beschreibt jede Datei, die 3D-Modelle, den Deploy, den Online-Server, Datenschutz und Grenzen. [CONTRIBUTING.de.md](CONTRIBUTING.de.md) erklärt, wie Fehlerberichte und Pull Requests ablaufen.

## Vorbilder

Angelehnt an *The Battle of Polytopia* von Midjiwan. Poly Battle ist ein unabhängiges Fanprojekt und steht in keiner Verbindung zu Midjiwan. Der Aufbau der Oberfläche orientiert sich an Mini Metro.

## Lizenz

Veröffentlicht unter der [MIT-Lizenz](LICENSE).

---

<p align="center"><sub>Gemacht in Berlin von <a href="https://jorven.de">Jorven</a></sub></p>
