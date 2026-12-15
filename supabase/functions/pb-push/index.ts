// Poly Battle: Push-Nachricht "Du bist am Zug" (Edge Function pb-push).
//
//   POST { op: 'key' }                  -> { key }  öffentlicher VAPID-Schlüssel
//   POST { op: 'turn', id, token }      -> { sent } benachrichtigt, wer jetzt dran ist
//
// Ob und an wen gesendet wird, entscheidet die Datenbank (pb_push_claim): nur
// Mitspieler dürfen melden, nur ein anderer Mensch am Zug, jeder Spielstand
// höchstens einmal. Das VAPID-Schlüsselpaar erzeugt die Funktion beim ersten
// Aufruf selbst und legt es in pb_private.config ab (pb_push_vapid), so geht
// der geheime Schlüssel durch keine Datei und kein Repo.
// Bereitstellen: Supabase-Dashboard oder `supabase functions deploy pb-push`.
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false }
});

const b64u = (buf: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

type Keys = { public: string; private: string };
let keys: Keys | null = null;

async function vapid(): Promise<Keys> {
  if (keys) return keys;
  let { data, error } = await sb.rpc('pb_push_vapid');
  if (error) throw error;
  if (!data || !data.public || !data.private) {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const pub = b64u(await crypto.subtle.exportKey('raw', kp.publicKey));
    const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
    ({ data, error } = await sb.rpc('pb_push_vapid', { p_public: pub, p_private: jwk.d }));
    if (error) throw error;
  }
  keys = data as Keys;
  return keys;
}

const TEXT: Record<string, (r: number) => string> = {
  de: r => `Du bist am Zug (Runde ${r})`,
  en: r => `It's your turn (turn ${r})`
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  let body: { op?: string; id?: string; token?: string };
  try { body = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
  try {
    const k = await vapid();
    if (body.op === 'key') return json({ key: k.public });
    if (body.op !== 'turn') return json({ error: 'unknown op' }, 400);
    if (typeof body.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.id) || typeof body.token !== 'string' || body.token.length > 200) {
      return json({ error: 'bad request' }, 400);
    }
    const { data, error } = await sb.rpc('pb_push_claim', { p_id: body.id, p_token: body.token });
    if (error) throw error;
    if (!data) return json({ sent: 0 });
    let sent = 0;
    for (const s of data.subs as { endpoint: string; p256dh: string; auth: string; lang: string }[]) {
      const payload = JSON.stringify({
        title: 'Poly Battle',
        body: (TEXT[s.lang] || TEXT.de)(data.round),
        url: '/#' + body.id,
        tag: 'pb-turn-' + body.id
      });
      try {
        const det = webpush.generateRequestDetails(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          payload,
          { vapidDetails: { subject: 'https://poly.jorven.de', publicKey: k.public, privateKey: k.private }, TTL: 86400, urgency: 'high' }
        );
        // Länge setzt fetch selbst.
        const headers = { ...det.headers } as Record<string, string>;
        delete headers['Content-Length'];
        const res = await fetch(det.endpoint, { method: det.method, headers, body: new Uint8Array(det.body) });
        if (res.status === 404 || res.status === 410) await sb.rpc('pb_push_drop', { p_endpoint: s.endpoint });
        else if (res.ok) sent++;
      } catch (e) {
        console.error('push', e);
      }
    }
    return json({ sent });
  } catch (e) {
    console.error(e);
    return json({ error: 'server' }, 500);
  }
});
