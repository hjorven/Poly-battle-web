// Neues Admin-Passwort setzen. Gibt nur eine SQL-Anweisung für den Supabase
// SQL Editor aus und schreibt nichts ins Repository: Der Prüfwert steht
// ausschließlich in der Datenbank (Tabelle pb_private.config), nicht im
// öffentlichen Code. Aufruf:
//   npm run admin-passwort -- "lange Passphrase aus mehreren Wörtern"
// Danach die Anweisung im SQL Editor ausführen und im Spiel neu freischalten.

import { createHash } from 'node:crypto';

const MIN = 20;
const pw = (process.argv.slice(2).join(' ') || '').trim();
if (pw.length < MIN) {
  console.error(`Bitte eine Passphrase mit mindestens ${MIN} Zeichen angeben, z. B. vier zufällige Wörter:`);
  console.error('  npm run admin-passwort -- "<vier oder mehr zufällige Wörter, nicht dieses Beispiel>"');
  process.exit(1);
}
const sha = t => createHash('sha256').update(t).digest('hex');
// Schlüssel = SHA-256("pb-admin:" + Passwort) (wie keyFor in js/admin.js),
// Prüfwert = SHA-256(Schlüssel).
const check = sha(sha('pb-admin:' + pw));
console.log('Im Supabase SQL Editor ausführen (nicht ins Repository übernehmen):\n');
console.log(`insert into pb_private.config (key, value) values ('admin_check', '${check}')
  on conflict (key) do update set value = excluded.value;`);
