# Technical Overview

**English** · [Deutsch](Technik)

Poly Battle is plain HTML, CSS and JavaScript (ES modules) with no build step for development. The 3D view uses [Three.js](https://threejs.org/) 0.160 via an import map (the file lives under `vendor/` in the repository, no CDN needed); online mode uses [Supabase](https://supabase.com/).

## Getting started

```bash
npm install          # once: Playwright, ESLint and TypeScript
npm run lint         # ESLint (eslint.config.js)
npm run typecheck    # type check via JSDoc and // @ts-check (tsconfig.json, types/)
npm run serve        # static server at http://localhost:8080
npm test             # logic tests
npm run coverage     # logic tests with coverage (c8, report in coverage/index.html)
npm run test:browser # the real game in Chromium: menu, city, unit, research, overview, combat, random test
npm run wiki         # regenerate the wiki data pages (English and German)
npm run screenshots  # retake the screenshots under docs/ (docs/*.png)
```

## Structure

| File | Purpose |
|---|---|
| `index.html` | entry point, import map, all dialogs |
| `sw.js` | service worker: game available offline |
| `vendor/` | Three.js and supabase-js as files |
| `css/style.css` | styling |
| `js/config.js` | game data and balancing: units, tribes, technologies, buildings |
| `js/hex.js` | hex coordinates (axial) |
| `js/rules.js` | game rules as pure functions on the game state |
| `js/ai.js` | AI: `botStep` picks a step, `applyStep` carries it out |
| `js/render.js` | Three.js scene: terrain, units, cities, animations; a second small renderer for the 3D view in the build window |
| `js/model-units.js`, `js/model-buildings.js`, `js/model-kit.js` | 3D models of units, buildings and cities, and the shared kit (geometry and material cache, colours, basic shapes) |
| `js/ui.js` | top cards, sign on the object and toolbar, build window, research, turn report, menus |
| `js/main.js` | wiring: input, turn flow, AI loop, saving |
| `js/net.js` | online matches, profiles and leaderboard via Supabase |
| `js/actionlog.js` | move log of the daily and weekly challenge; used to replay the game for score verification |
| `js/save.js` | local save game with plausibility checks |
| `js/profile.js` | profile, levels, achievements, cosmetics, daily/weekly challenge |
| `js/campaign.js` | campaign missions |
| `js/admin.js`, `js/admin-panel.js` | admin/creative panel for testing (password, online only during your own turn) |
| `js/tutorial.js` | the five tutorial lessons |
| `js/names.js` | name check while typing; the same word list runs on the server (`pb_check_name`) |
| `js/share.js` | result image for sharing |
| `js/sound.js` | sound effects (Web Audio) |
| `js/i18n.js`, `js/lang/en.js` | languages: German is the base, `en.js` maps each German text to English; `startDom()` translates the page and everything added later |
| `test/logic.test.js` | tests for rules, AI, game state, profile |
| `scripts/gen-wiki.mjs` | generates the data pages of this wiki in English (`docs/wiki/`) and German (`docs/wiki/de/`); English texts for the game data live in `scripts/wiki-en.json` |
| `scripts/screenshots.mjs` | takes the screenshots under `docs/` in the real game |
| `scripts/verify-scores.mjs` | replays submitted challenges from the move log and stores the recomputed score (`.github/workflows/verify-scores.yml`, every 10 minutes) |
| `scripts/set-admin-password.mjs` | prints the SQL to set a new admin password (`npm run admin-passwort -- "…"`); the check value lives only in the database |
| `supabase/migrations/` | database schema and server functions |
| `build-dist.py` | copies the public files to `dist/` before each deploy |
| `wrangler.jsonc`, `_headers` | Cloudflare Workers configuration, security and cache headers |

## Interface

Inspired by Mini Metro: the map stays clear, the controls sit in floating cards along the edges, information about cities and units appears as a sign on the object, and actions as a toolbar at the bottom. Design: plain and angular, one typeface (system font), main colour forest green, stars in amber, hexagons only as markers and badges. All colours are CSS variables in `css/style.css`, once for light and once for dark.

The game is written in German: all texts in the code and in `index.html` are German, and so are code comments. Players see English or German: without a choice in the menu (Game settings, Language) the browser language decides (German for `de…`, otherwise English). Tests run with the browser locale `de-DE`. The privacy page exists twice: `datenschutz.html` (binding) and `privacy.html` (English translation); change both together. `js/lang/en.js` holds the English texts, keyed by the German text. Placeholders `{n}`, `{m}`, `{k}`, `{x}`, `{y}` match numbers, all others (`{a}`, `{b}` …) any text, which is then translated itself. Keys with HTML translate whole paragraphs (for example the How to play list). `js/i18n.js` translates text nodes and the attributes `title`, `placeholder` and `aria-label`; elements with `data-no-i18n` stay as they are. Where a sentence is built from pieces with HTML in between, the code uses `t('…', { … })` with the whole sentence. The language never touches rules, AI or saved games. New German text in the game needs an entry in `en.js`: `npm test` checks `index.html` and the game data, `PB_LANG=en npm run test:ui` lists texts that are still German in `ui-audit-fehlende-texte.json`.

## Principles

- **Rules are pure.** `rules.js` knows neither the DOM nor Three.js; everything that changes the game state lives there and is testable.
- **The game state is a JSON object.** It is saved locally, sent online and checked with `validState` on load.
- **Nothing may break the game.** Corrupted save games or profiles must never break the game; errors in the AI or in rendering side effects are caught.

## 3D models

There are no model files. `js/model-units.js` (units), `js/model-buildings.js` (buildings and cities) and `js/render.js` (resources, landmarks, roads, bridges) build everything from Three.js primitives (`box`, `cyl`, `cone`, `ico`) with flat-shaded Lambert materials:

- `unitBody(type, color)` builds every unit type. People are made by `person()`: legs, torso, head and two arms whose hand groups stay upright, so weapons attached there sit in the hand.
- `buildingNode(type)`, `improvementNode(type)`, `resourceNode(type)` and the nodes for ruins, camps, lighthouses, roads and bridges build the rest of the map.
- Geometries are cached by their dimensions (`geo()`), and materials that never change are shared per colour (`mat()`). Only parts in the team colour get a fresh material, so units can be created and removed without piling up GPU resources.
- The shadow map is redrawn every frame while something moves, and every fourth frame otherwise. When the map has been idle for 1.5 seconds it renders every second frame, and not at all while a full-screen menu covers it. On phones the pixel ratio is capped at 1.5.
- If the browser drops the WebGL context, rendering stops and the board is rebuilt from the last state once the context is restored.

New models should fit the low-poly medieval look: a few primitives, flat colours, no textures.

## Deployment

The game is served by Cloudflare Workers (static assets) at [poly.jorven.de](https://poly.jorven.de/). Every push to `main` deploys automatically. Before each deploy, Cloudflare runs `python3 build-dist.py`, which copies only the public files (`index.html`, `datenschutz.html`, `sw.js`, `manifest.webmanifest`, `_headers`, `css/`, `js/`, `icons/`, `vendor/`) into `dist/`. `wrangler.jsonc` binds the Worker to `poly.jorven.de` and turns off the `*.workers.dev` address and preview URLs. `_headers` sets the Content Security Policy and cache times. Scripts may only come from the site itself: there is no `'unsafe-inline'`, the only inline script is the import map, allowed by its SHA-256 hash in `_headers` and in the CSP meta tag of `index.html` (`npm test` checks both). Further scripts go into files under `js/`, like `js/theme-init.js` and `js/boot-check.js`.

The service worker (`sw.js`) asks the network first, so a new deploy is active on the next page load once the one-hour browser cache for `css/`, `js/` and `vendor/` (set in `_headers`) has expired; the cached copy is only used offline. New game files belong in the `CORE` list in `sw.js`, so they are cached on the first visit and not only once they have been loaded.

Database migrations are not deployed with the game. They are applied to Supabase separately.

## Online server

All tables are locked for clients (row level security without grants). Reading and writing only happens through database functions that validate their input:

- Matches: `create_match`, `join_match`, `save_match` – only players in the match whose turn it is may save.
- Profiles and leaderboard: `pb_claim_name`, `pb_my_profile`, `pb_save_profile`, `pb_submit_score`, `pb_leaderboard` – names are checked; challenge scores only count after `scripts/verify-scores.mjs` has replayed the game from the move log.

Player IDs are stored in the database only as SHA-256 checksums. The server does not recompute the game rules, but when saving it checks whether the new state is possible at all (`pb_check_plausible`): turn, technologies, stars, units, cities and victory compared with the stored state, with generous limits. Test matches from the admin panel are exempt and visibly marked for all players.

## Privacy and limits

The database stores game states, names, profile data and scores, but no email addresses and no accounts. Player IDs are stored only as SHA-256 checksums. The privacy policy for players is [datenschutz.html](https://github.com/hjorven/Poly-battle-web/blob/main/datenschutz.html) (German, linked in the game menu), with an English translation in [privacy.html](https://github.com/hjorven/Poly-battle-web/blob/main/privacy.html).

`save_match` also checks the turn order (next player, round, turn limit, score victory only at the limit) and that the cities, units, technologies and stars of tribes that did not move only change in ways the rules allow. What the moving player does with their own units is not recomputed on the server. In online matches the fog of war exists only in the display: other players receive the full state and could read it from the browser console.

Rate limits: per network 20 new matches and 60 leaderboard submissions per hour; per player 20 running matches; per profile 3 submissions waiting for verification; move logs up to 96 KB. The same log counts only once per challenge.

Retention (cleaned up on every new match, submission and name choice, see `pb_cleanup`): online matches 30 days after the last move (7 days without opponents), submissions with move log 30 days, leaderboard entries 90 days, profiles 365 days after the last change (180 days without progress), salted IP checksums 1 day.

## Tests

`npm test` checks rules, combat, AI games, game state, profile and admin tools, including a random test (fuzzing) of the rules. `npm run test:browser` plays the real game in Chromium. `npm run coverage` measures which lines and branches of the logic files the tests reach (settings and minimum values in `.c8rc.json`); GitHub shows the table in each run's summary and keeps the full report as the `testabdeckung` artifact. GitHub runs the logic, browser and database tests on every pull request and every push to `main` (`.github/workflows/tests.yml`). Interface changes should also be tried in the browser on PC and tablet.

## Wiki and documentation

The wiki lives as Markdown under `docs/wiki/` in the repository: English is the main language, the German pages are under `docs/wiki/de/`. On every push to `main`, `.github/workflows/wiki.yml` copies the folder to the GitHub wiki. README and CONTRIBUTING also exist in English (`README.md`, `CONTRIBUTING.md`) and German (`README.de.md`, `CONTRIBUTING.de.md`). If you change text on a page, change it in both languages.
