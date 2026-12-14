-- Poly Battle: Mitspieler (Suchtfaktor-Paket 6)
--
--  * Kurze Einladungscodes: 6 Zeichen ohne verwechselbare Zeichen (kein 0/O,
--    1/I/L). Jede Partie bekommt beim Anlegen einen Code; pb_code_lookup
--    liefert dazu die Partie-ID (mit Mengenbremse gegen Durchprobieren).
--  * Revanche online: Wer in einer beendeten Partie saß, legt mit
--    pb_rematch eine neue an. Die alte Partie merkt sich die neue (Spalte
--    rematch), die Klingel meldet es den anderen, sie treten per Knopf bei.
--    Klicken zwei gleichzeitig, landen beide in derselben neuen Partie.
--  * Offene Partien: Wer eine Partie anlegt, kann sie in die öffentliche
--    Liste stellen (pb_set_listed). pb_open_matches zeigt nur Partien mit
--    freiem Platz, ohne Namen oder Spielstand.
--
-- Abwärtskompatibel: nur neue Spalten und Funktionen, bestehende Funktionen
-- bleiben unverändert. Erst diese Migration einspielen, dann den Code mergen.

alter table public.matches add column if not exists code text;
alter table public.matches add column if not exists rematch uuid;
alter table public.matches add column if not exists listed boolean not null default false;

-- Zufallscode aus 31 Zeichen (gen_random_uuid ist kryptografisch zufällig).
create or replace function public.pb_new_code()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  abc constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  b bytea;
  c text;
begin
  loop
    b := uuid_send(gen_random_uuid());
    c := '';
    for i in 0..5 loop
      c := c || substr(abc, 1 + (get_byte(b, i) % 31), 1);
    end loop;
    exit when not exists (select 1 from public.matches where code = c);
  end loop;
  return c;
end;
$$;

create or replace function public.pb_match_code()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.code is null then
    new.code := public.pb_new_code();
  end if;
  return new;
end;
$$;

drop trigger if exists pb_match_code on public.matches;
create trigger pb_match_code before insert on public.matches
  for each row execute function public.pb_match_code();

-- Bestehende Partien bekommen ebenfalls einen Code (ohne Klingel).
alter table public.matches disable trigger pb_match_ring;
update public.matches set code = public.pb_new_code() where code is null;
alter table public.matches enable trigger pb_match_ring;

create unique index if not exists matches_code_key on public.matches (code);

-- Code -> Partie-ID. Groß-/Kleinschreibung, Leerzeichen und Bindestriche
-- egal. Unbekannter Code: null.
create or replace function public.pb_code_lookup(p_code text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c text := upper(regexp_replace(coalesce(p_code, ''), '[\s-]', '', 'g'));
begin
  if c !~ '^[A-Z0-9]{6}$' then
    return null;
  end if;
  perform public.pb_rate_hit('code', 60, 600, interval '1 hour',
    'Zu viele Codes ausprobiert. Versuch es in einer Stunde noch einmal');
  return (select id from public.matches where code = c);
end;
$$;

-- Revanche: neue Partie mit dem gleichen Kreis. Nur wer in der alten Partie
-- saß, und erst wenn sie vorbei ist. Gibt es schon eine Revanche, tritt der
-- Aufrufer ihr bei (gleiches Ergebnis wie join_match). Die neue Partie hat
-- so viele menschliche Plätze, wie in der alten besetzt waren.
create or replace function public.pb_rematch(p_id uuid, p_token text, p_state jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  m public.matches;
  r text;
  c jsonb;
begin
  if p_token is null or length(p_token) < 16 then
    raise exception 'Ungültige Spieler-Kennung';
  end if;
  select * into m from public.matches where id = p_id for update;
  if not found then
    raise exception 'Spiel nicht gefunden';
  end if;
  r := public.pb_role_of(m, public.pb_hash(p_token));
  if r is null then
    raise exception 'Nur Mitspieler können eine Revanche starten';
  end if;
  if m.game_state->>'winner' is null and not coalesce((m.game_state->>'abandoned')::boolean, false) then
    raise exception 'Die Partie läuft noch';
  end if;
  if m.rematch is not null and exists (select 1 from public.matches where id = m.rematch) then
    return public.join_match(m.rematch, p_token);
  end if;
  if cardinality(public.pb_human_roles(p_state)) <> (select count(*) from jsonb_object_keys(m.seats)) then
    raise exception 'Die Revanche braucht gleich viele Mitspieler';
  end if;
  c := public.create_match(p_state, p_token);
  update public.matches set rematch = (c->>'id')::uuid where id = p_id;
  return jsonb_build_object('match', c, 'role', 'player_1');
end;
$$;

-- In die Liste offener Partien stellen oder herausnehmen (nur wer die
-- Partie angelegt hat).
create or replace function public.pb_set_listed(p_id uuid, p_token text, p_on boolean)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  m public.matches;
begin
  select * into m from public.matches where id = p_id for update;
  if not found or public.pb_role_of(m, public.pb_hash(coalesce(p_token, ''))) is distinct from 'player_1' then
    raise exception 'Nur wer die Partie angelegt hat, kann sie in die Liste stellen';
  end if;
  update public.matches set listed = coalesce(p_on, false) where id = p_id;
  return coalesce(p_on, false);
end;
$$;

-- Offene Partien mit freiem Platz, die in den letzten 2 Tagen angelegt
-- wurden oder noch Züge hatten. Ohne Namen, ohne Spielstand.
create or replace function public.pb_open_matches()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(x order by x->>'created_at' desc), '[]'::jsonb)
    from (
      select jsonb_build_object(
          'id', m.id,
          'code', m.code,
          'humans', cardinality(public.pb_human_roles(m.game_state)),
          'joined', (select count(*) from jsonb_object_keys(m.seats)),
          'ai', jsonb_array_length(coalesce(m.game_state->'ai', '[]'::jsonb)),
          'mapSize', m.game_state->>'mapSize',
          'turnLimit', m.game_state->'turnLimit',
          'round', coalesce((m.game_state->>'round')::int, 1),
          'created_at', m.created_at) as x
        from public.matches m
       where m.listed
         and m.game_state->>'winner' is null
         and not coalesce((m.game_state->>'abandoned')::boolean, false)
         and m.last_move_at > now() - interval '2 days'
         and exists (select 1 from unnest(public.pb_human_roles(m.game_state)) as h where not m.seats ? h)
       order by m.created_at desc
       limit 20
    ) t
$$;

revoke all on function public.pb_new_code() from public, anon, authenticated;
revoke all on function public.pb_match_code() from public, anon, authenticated;
revoke all on function public.pb_code_lookup(text) from public;
revoke all on function public.pb_rematch(uuid, text, jsonb) from public;
revoke all on function public.pb_set_listed(uuid, text, boolean) from public;
revoke all on function public.pb_open_matches() from public;
grant execute on function public.pb_code_lookup(text) to anon, authenticated;
grant execute on function public.pb_rematch(uuid, text, jsonb) to anon, authenticated;
grant execute on function public.pb_set_listed(uuid, text, boolean) to anon, authenticated;
grant execute on function public.pb_open_matches() to anon, authenticated;
