-- Poly Battle: Push-Nachricht "Du bist am Zug" (Suchtfaktor-Paket 6b)
--
-- Ablauf: Der Browser meldet sein Push-Abo (Adresse beim Push-Dienst des
-- Browsers und zwei öffentliche Schlüssel) mit pb_push_subscribe an. Nach
-- jedem gespeicherten Zug ruft der Client die Edge Function pb-push auf; sie
-- fragt mit pb_push_claim (nur service_role), wer jetzt dran ist, und schickt
-- an dessen Abos eine Nachricht. Jeder Spielstand (rev) wird höchstens einmal
-- gemeldet, nur menschliche Spieler, nur laufende Partien.
--
-- Datenschutz: gespeichert werden Abo-Adresse, Schlüssel, Sprache und die
-- Prüfsumme der Spieler-Kennung (nie die Kennung). Abos, die 180 Tage nicht
-- benutzt wurden, und Abos, die der Push-Dienst ablehnt, werden gelöscht.
-- Höchstens 5 Abos (Geräte) pro Kennung.
--
-- Abwärtskompatibel, enthält kein DROP. Erst einspielen, dann den Code mergen.

create table if not exists public.pb_push_subs (
  endpoint text primary key,
  token_hash text not null,
  p256dh text not null,
  auth text not null,
  lang text not null default 'de',
  created_at timestamptz not null default now(),
  used_at timestamptz not null default now()
);
create index if not exists pb_push_subs_token on public.pb_push_subs (token_hash);
alter table public.pb_push_subs enable row level security;
revoke all on table public.pb_push_subs from public, anon, authenticated;

create table if not exists public.pb_push_sent (
  match_id uuid primary key,
  rev int not null,
  at timestamptz not null default now()
);
alter table public.pb_push_sent enable row level security;
revoke all on table public.pb_push_sent from public, anon, authenticated;

-- Nur Push-Dienste der Browser, nie beliebige Adressen (die Edge Function
-- schickt an diese Adressen; sonst ließe sie sich als Proxy missbrauchen).
create or replace function public.pb_push_endpoint_ok(e text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select e is not null and length(e) <= 1000
     and e ~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com|push\.services\.mozilla\.com)/'
$$;

create or replace function public.pb_push_subscribe(p_token text, p_endpoint text, p_p256dh text, p_auth text, p_lang text default 'de')
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  h text;
begin
  if p_token is null or length(p_token) < 16 then
    raise exception 'Ungültige Spieler-Kennung';
  end if;
  if not public.pb_push_endpoint_ok(p_endpoint) then
    raise exception 'Unbekannter Push-Dienst';
  end if;
  if p_p256dh is null or p_p256dh !~ '^[A-Za-z0-9_=-]{20,200}$' or p_auth is null or p_auth !~ '^[A-Za-z0-9_=-]{8,100}$' then
    raise exception 'Ungültiges Push-Abo';
  end if;
  perform public.pb_rate_hit('push', 30, 300, interval '1 hour',
    'Zu viele Anmeldungen für Mitteilungen. Versuch es in einer Stunde noch einmal');
  h := public.pb_hash(p_token);
  insert into public.pb_push_subs (endpoint, token_hash, p256dh, auth, lang)
  values (p_endpoint, h, p_p256dh, p_auth, case when p_lang = 'en' then 'en' else 'de' end)
  on conflict (endpoint) do update
    set token_hash = excluded.token_hash, p256dh = excluded.p256dh, auth = excluded.auth,
        lang = excluded.lang, used_at = now();
  -- Höchstens 5 Geräte je Kennung, alte Abos aufräumen.
  delete from public.pb_push_subs s
   where s.token_hash = h
     and s.endpoint not in (select x.endpoint from public.pb_push_subs x where x.token_hash = h order by x.used_at desc limit 5);
  delete from public.pb_push_subs where used_at < now() - interval '180 days';
  delete from public.pb_push_sent where at < now() - interval '30 days';
  return true;
end;
$$;

create or replace function public.pb_push_unsubscribe(p_token text, p_endpoint text)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  with d as (
    delete from public.pb_push_subs
     where endpoint = p_endpoint and token_hash = public.pb_hash(coalesce(p_token, ''))
    returning 1)
  select exists (select 1 from d)
$$;

-- Für die Edge Function: Ist der Aufrufer Mitspieler und ist jetzt ein
-- anderer Mensch am Zug, der noch keine Nachricht zu diesem Stand bekam?
-- Dann dessen Abos (und den Stand als gemeldet merken), sonst null.
create or replace function public.pb_push_claim(p_id uuid, p_token text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  m public.matches;
  me text;
  who text;
  h text;
  rv int;
  subs jsonb;
begin
  select * into m from public.matches where id = p_id;
  if not found then return null; end if;
  me := public.pb_role_of(m, public.pb_hash(coalesce(p_token, '')));
  if me is null then return null; end if;
  if m.game_state->>'winner' is not null or coalesce((m.game_state->>'abandoned')::boolean, false) then return null; end if;
  who := m.game_state->>'turn';
  if who is null or who = me or public.pb_is_ai(m.game_state, who) then return null; end if;
  h := m.seats->>who;
  if h is null then return null; end if;
  rv := coalesce((m.game_state->>'rev')::int, 0);
  insert into public.pb_push_sent as s (match_id, rev) values (p_id, rv)
  on conflict (match_id) do update set rev = excluded.rev, at = now()
    where s.rev < excluded.rev;
  if not found then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth, 'lang', s.lang)), '[]'::jsonb)
    into subs from public.pb_push_subs s where s.token_hash = h;
  update public.pb_push_subs set used_at = now() where token_hash = h;
  return jsonb_build_object('round', coalesce((m.game_state->>'round')::int, 1), 'subs', subs);
end;
$$;

-- Abo, das der Push-Dienst ablehnt (abgelaufen, abgemeldet): löschen.
create or replace function public.pb_push_drop(p_endpoint text)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  delete from public.pb_push_subs where endpoint = p_endpoint
$$;

-- VAPID-Schlüsselpaar des Servers. Die Edge Function erzeugt es beim ersten
-- Aufruf selbst und legt es hier ab; der geheime Teil verlässt die Datenbank
-- nur zur Edge Function (service_role). Gewinnt bei gleichzeitigem Anlegen
-- das erste Paar.
create or replace function public.pb_push_vapid(p_public text default null, p_private text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_public is not null and p_private is not null then
    insert into pb_private.config (key, value) values ('vapid_public', p_public) on conflict (key) do nothing;
    insert into pb_private.config (key, value) values ('vapid_private', p_private) on conflict (key) do nothing;
  end if;
  return (select jsonb_build_object(
    'public', (select value from pb_private.config where key = 'vapid_public'),
    'private', (select value from pb_private.config where key = 'vapid_private')));
end;
$$;

revoke all on function public.pb_push_endpoint_ok(text) from public, anon, authenticated;
revoke all on function public.pb_push_subscribe(text, text, text, text, text) from public;
revoke all on function public.pb_push_unsubscribe(text, text) from public;
revoke all on function public.pb_push_claim(uuid, text) from public, anon, authenticated;
revoke all on function public.pb_push_drop(text) from public, anon, authenticated;
revoke all on function public.pb_push_vapid(text, text) from public, anon, authenticated;
grant execute on function public.pb_push_subscribe(text, text, text, text, text) to anon, authenticated;
grant execute on function public.pb_push_unsubscribe(text, text) to anon, authenticated;
grant execute on function public.pb_push_claim(uuid, text) to service_role;
grant execute on function public.pb_push_drop(text) to service_role;
grant execute on function public.pb_push_vapid(text, text) to service_role;
