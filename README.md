<p align="center">
  <img src="docs/banner.svg" alt="Poly Battle: A turn-based strategy game on a hex map in low-poly 3D, inspired by Polytopia." width="100%">
</p>

<p align="center">
  <a href="https://poly.jorven.de/"><b>Play</b></a> ·
  <a href="https://jorven.de">jorven.de</a> ·
  <a href="#run-locally">Run locally</a>
</p>

A turn-based strategy game on a hex map in low-poly 3D, inspired by Polytopia.

**English** · [Deutsch](README.de.md)

> **Note:** The game itself is currently in German only. The [wiki](https://github.com/hjorven/Poly-battle-web/wiki) names every button and menu in German with an English translation, for example **Zug beenden** (End turn).

<p align="center">
  <img src="docs/hero.webp" alt="Top-down drawing of a hex map: a city in the middle with its territory outlined in lime, fields, forests, water and mines around it" width="100%">
</p>

## Features

- 12 tribes, each with its own start (technology, units or bonus stars) and trait, 25 land, sea and air units, and 45 technologies in a tree with five tiers.
- Play against the AI, hotseat on one device, or online via a link, with 2 to 5 players.
- 13 campaign missions, a five-lesson tutorial, and a daily and weekly challenge with a leaderboard.
- A hint button that shows what the AI would do in your place, and a replay of every turn after the game.
- Cities are built up in a 3D view of the city area that shows how many stars per turn each building adds before you place it.
- A profile with levels and 20 achievements that moves to another device with a profile code.
- Plays on PC, tablet and phone, with mouse, keyboard or touch, and no account.
- The game text is in German. The [wiki](https://github.com/hjorven/Poly-battle-web/wiki) explains rules and stats in English and German.

## The hard part

The 3D models. The game has no model files: every unit, building and landmark is put together in code, mostly from Three.js boxes, cylinders, cones and icosahedra, in [`js/model-units.js`](js/model-units.js) and [`js/model-buildings.js`](js/model-buildings.js). A knight is a horse made of eight boxes, a rider whose hands stay upright however the arms swing so the lance and shield sit right, and a saddle cloth in the team colour. `unitBody()` builds every unit type like this. The hard part was keeping a map full of these models smooth on phones: geometries are cached by size (`geo()`), materials are shared per colour (`mat()`), and the shadow map is redrawn every frame only while something moves, otherwise every fourth frame.

## Tech stack

- JavaScript as ES modules, no framework and no bundler
- Three.js 0.160.0 for the 3D map, checked in under `vendor/`
- Supabase (Postgres functions and Realtime) for online matches, profiles and the leaderboard; local games are saved in `localStorage`
- Cloudflare Workers (static assets) for hosting at poly.jorven.de, deployed from `main`
- Node.js and Playwright for the tests, GitHub Actions for CI and score verification

## Run locally

Requirements: Git, Node.js 22, Python 3 (or any other static web server)

```bash
git clone https://github.com/hjorven/Poly-battle-web.git
cd Poly-battle-web
npm install
npm run serve
```

Then open http://localhost:8080.

There is no build step for development: change a file and reload the page. Games against the AI, hotseat, tutorial, campaign and challenges work offline. Online matches and the leaderboard use the Supabase project set in `js/net.js`.

## Tests

```bash
npm test               # rules, combat, AI games, save games, profile, random rule test
npm run test:browser   # plays the real game in Chromium
npm run test:db        # server functions against a local Postgres (see scripts/test-db.sh)
```

GitHub Actions runs all three on every pull request and every push to `main`.

## Project structure

```text
Poly-battle-web/
├── index.html             entry point, import map, dialogs
├── css/style.css          light and dark theme, phone rules under html.phone
├── js/
│   ├── config.js          game data and balancing (units, tribes, technologies)
│   ├── rules.js           game rules as pure functions on the game state
│   ├── ai.js              AI opponents and the hint button
│   ├── render.js          Three.js scene, terrain, animations
│   ├── model-*.js         3D models of units, buildings and cities
│   ├── ui.js              cards, signs, toolbar, build window, menus
│   ├── main.js            input, turn flow, saving
│   └── net.js             online matches, profiles, leaderboard
├── vendor/                Three.js and supabase-js
├── sw.js                  service worker for offline play
├── supabase/migrations/   database schema and server functions
├── scripts/               wiki generator, screenshots, score verification
├── test/                  logic, browser and database tests
├── docs/wiki/             wiki pages (English, German under de/)
├── build-dist.py          copies the public files to dist/ before each deploy
└── wrangler.jsonc         Cloudflare Workers config
```

The wiki page [Technical Overview](https://github.com/hjorven/Poly-battle-web/wiki/Technical-Overview) covers every file, the 3D models, deployment, the online server, privacy and limits. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to report bugs and open pull requests.

## Credits

Inspired by *The Battle of Polytopia* by Midjiwan. Poly Battle is an independent fan project and is not affiliated with Midjiwan. The interface layout takes its cue from Mini Metro.

## License

Released under the [MIT License](LICENSE).

---

<p align="center"><sub>Made in Berlin by <a href="https://jorven.de">Jorven</a></sub></p>
