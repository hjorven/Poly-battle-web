-- Admin-Passwort nur noch auf dem Server prüfen.
--
-- Bisher stand der Prüfwert (SHA-256 des Admin-Schlüssels) im öffentlichen
-- Code (js/admin.js) und in einer Migration. Ein kurzes Passwort ließe sich
-- daraus offline durchprobieren. Ab jetzt steht er nur noch in einer Tabelle,
-- die über die API niemand lesen kann; das Spiel fragt pb_admin_verify.
--
-- Abwärtskompatibel: Die Tabelle startet mit dem bisherigen (ohnehin schon
-- öffentlichen) Prüfwert, damit nichts ausfällt. Danach ein neues, langes
-- Passwort setzen: `npm run admin-passwort -- "…"` gibt die SQL-Anweisung
-- für den SQL Editor aus und schreibt nichts ins Repository.

create schema if not exists pb_private;
revoke all on schema pb_private from public;
do $$ begin
  execute 'revoke all on schema pb_private from anon, authenticated';
exception when undefined_object then null; end $$;

create table if not exists pb_private.config (
  key text primary key,
  value text not null
);
revoke all on table pb_private.config from public;
do $$ begin
  execute 'revoke all on table pb_private.config from anon, authenticated';
exception when undefined_object then null; end $$;

insert into pb_private.config (key, value)
values ('admin_check', 'bb5f3a11c3a31872ff6e9eab6f22e98bf68cbf7282592f0539deff43fcdb2d5a')
on conflict (key) do nothing;

-- Prüfwert aus der Tabelle (null, wenn keiner gesetzt ist: dann ist Admin aus).
create or replace function public.pb_admin_check()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select value from pb_private.config where key = 'admin_check'
$$;

-- stable statt immutable: der Prüfwert kann sich jetzt ändern.
create or replace function public.pb_admin_ok(p_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(p_key is not null and p_key ~ '^[0-9a-f]{64}$'
     and encode(sha256(convert_to(p_key, 'UTF8')), 'hex') = public.pb_admin_check(), false)
$$;

-- Für das Spiel: Stimmt der Schlüssel? Verrät nur ja oder nein.
create or replace function public.pb_admin_verify(p_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.pb_admin_ok(p_key)
$$;

revoke all on function public.pb_admin_check() from public, anon, authenticated;
revoke all on function public.pb_admin_ok(text) from public, anon, authenticated;
revoke all on function public.pb_admin_verify(text) from public;
grant execute on function public.pb_admin_verify(text) to anon, authenticated;
