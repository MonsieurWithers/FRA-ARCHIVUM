-- =====================================================================
--  FEDERAL RESEARCH AGENCY — ARCHIVUM
--  Schéma Supabase complet. À coller en une fois dans :
--  Supabase > SQL Editor > New query > Run
--  Le script peut être relancé sans casser les données existantes.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- TABLES
-- ---------------------------------------------------------------------

-- Profils des agents (1 ligne par compte de connexion)
create table if not exists public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  username     text unique not null,
  display_name text not null,
  role         text not null default 'agent' check (role in ('agent','gm')),
  clearance    int  not null default 0 check (clearance between 0 and 5),
  active       boolean not null default true,
  notes        text default '',
  created_at   timestamptz not null default now()
);

-- Comptes en attente de création (le MJ remplit cette table, puis le compte est créé)
create table if not exists public.agent_invites (
  username     text primary key,
  display_name text,
  role         text not null default 'agent' check (role in ('agent','gm')),
  clearance    int  not null default 0,
  created_at   timestamptz not null default now()
);

-- Dossiers (métadonnées visibles dans l'index)
create table if not exists public.documents (
  id          uuid primary key default gen_random_uuid(),
  code        text not null default '',
  title       text not null default 'Sans titre',
  category    text not null default 'Rapport',
  clearance   int  not null default 0 check (clearance between 0 and 5),
  published   boolean not null default false,
  listed      boolean not null default true,   -- visible dans l'index même sans accès
  locked      boolean not null default false,  -- protégé par un code (géré automatiquement)
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Contenu des dossiers (lisible uniquement avec l'accès)
create table if not exists public.document_contents (
  document_id uuid primary key references public.documents(id) on delete cascade,
  summary     text not null default '',
  body        text not null default ''
);

-- Codes d'accès des dossiers (MJ uniquement)
create table if not exists public.document_secrets (
  document_id uuid primary key references public.documents(id) on delete cascade,
  password    text not null default ''
);

-- Accès dérogatoires (code trouvé, piratage réussi, ou accordé par le MJ)
create table if not exists public.document_unlocks (
  document_id uuid references public.documents(id) on delete cascade,
  user_id     uuid references public.profiles(id) on delete cascade,
  source      text not null default 'code',
  created_at  timestamptz not null default now(),
  primary key (document_id, user_id)
);

-- Pièces jointes et médiathèque (document_id null = médiathèque MJ)
create table if not exists public.attachments (
  id           uuid primary key default gen_random_uuid(),
  document_id  uuid references public.documents(id) on delete cascade,
  name         text not null,
  kind         text not null default 'file',   -- pdf | image | video | audio | file
  mime         text default '',
  storage_path text not null unique,
  size         bigint default 0,
  sort_order   int not null default 0,
  created_at   timestamptz not null default now()
);

-- Événements en direct envoyés par le MJ
create table if not exists public.events (
  id         uuid primary key default gen_random_uuid(),
  type       text not null,          -- alert | transmission | hack | decrypt | notice
  target     uuid references public.profiles(id) on delete cascade, -- null = tous
  payload    jsonb not null default '{}'::jsonb,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

-- Réponses des joueurs aux événements
create table if not exists public.event_responses (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid references public.events(id) on delete cascade,
  user_id    uuid references public.profiles(id) on delete cascade,
  success    boolean,
  data       jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Colonnes ajoutées (v2) : affectation des agents et division émettrice des dossiers
alter table public.profiles      add column if not exists division    text not null default '';
alter table public.profiles      add column if not exists affiliation text not null default '';
alter table public.agent_invites add column if not exists division    text not null default '';
alter table public.agent_invites add column if not exists affiliation text not null default '';
alter table public.documents     add column if not exists division    text not null default '';

-- Colonnes ajoutées (v3) : date des dossiers, tags, photo principale, photos du personnel
alter table public.documents add column if not exists doc_date date;
alter table public.documents add column if not exists tags text[] not null default '{}';
alter table public.documents add column if not exists cover_attachment uuid references public.attachments(id) on delete set null;
alter table public.profiles  add column if not exists photo_path text not null default '';

-- Colonnes ajoutées (v6) : signataire du mémo et signature manuscrite
alter table public.documents add column if not exists sign_name  text not null default '';
alter table public.documents add column if not exists sign_title text not null default '';
alter table public.documents add column if not exists sign_style text not null default '';
alter table public.documents add column if not exists sign_image uuid references public.attachments(id) on delete set null;

-- Incidents placés sur le globe (module Cartographie)
create table if not exists public.map_markers (
  id          uuid primary key default gen_random_uuid(),
  code        text not null default '',
  title       text not null default 'Incident',
  description text not null default '',
  lat         double precision not null default 0,
  lon         double precision not null default 0,
  event_date  date,
  status      text not null default 'actif' check (status in ('actif','confine','clos')),
  clearance   int  not null default 0 check (clearance between 0 and 5),
  published   boolean not null default false,
  document_id uuid references public.documents(id) on delete set null,
  created_at  timestamptz not null default now()
);

-- Uplinks (v4) : terminaux à pirater à deux, historique et verrouillage des consoles
alter table public.profiles add column if not exists console_locked_until timestamptz;

create table if not exists public.uplinks (
  id              uuid primary key default gen_random_uuid(),
  name            text not null default 'Uplink',
  ip              text not null,
  sequences       int  not null default 7 check (sequences between 7 and 20),
  time_limit      int  not null default 420 check (time_limit between 60 and 3600),
  error_delay     int  not null default 20 check (error_delay between 0 and 300),
  lock_hours      int  not null default 24 check (lock_hours between 0 and 720),
  reward_document uuid references public.documents(id) on delete set null,
  allow_solo      boolean not null default false,
  active          boolean not null default true,
  created_at      timestamptz not null default now()
);

create table if not exists public.uplink_runs (
  id         uuid primary key default gen_random_uuid(),
  uplink_id  uuid references public.uplinks(id) on delete cascade,
  user_id    uuid references public.profiles(id) on delete cascade,
  partner    uuid,
  role       text not null default '',
  success    boolean not null default false,
  errors     int not null default 0,
  seconds    int not null default 0,
  created_at timestamptz not null default now()
);

-- Uplinks (v5) : session distante après réussite (fichiers, opérations), récupération selon les erreurs
alter table public.uplinks add column if not exists clean_errors int not null default 1;
alter table public.uplinks add column if not exists files   jsonb not null default '[]'::jsonb;  -- [{name, body}]
alter table public.uplinks add column if not exists actions jsonb not null default '[]'::jsonb;  -- [{cmd, description, response, once}]
alter table public.document_unlocks add column if not exists degraded int not null default 0;   -- % de données perdues (0 = intact)

create table if not exists public.uplink_action_log (
  id         uuid primary key default gen_random_uuid(),
  uplink_id  uuid references public.uplinks(id) on delete cascade,
  user_id    uuid references public.profiles(id) on delete cascade,
  cmd        text not null,
  created_at timestamptz not null default now()
);

create index if not exists events_created_idx on public.events(created_at desc);
create index if not exists responses_event_idx on public.event_responses(event_id);
create index if not exists attachments_doc_idx on public.attachments(document_id);

-- ---------------------------------------------------------------------
-- FONCTIONS UTILITAIRES (security definer = contournent RLS en interne)
-- ---------------------------------------------------------------------

create or replace function public.is_gm() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from profiles where id = auth.uid() and role = 'gm' and active);
$$;

create or replace function public.is_agent() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from profiles where id = auth.uid() and active);
$$;

-- Règle d'accès à un dossier :
--   MJ  -> toujours
--   Agent -> dossier publié ET ( (niveau suffisant ET pas de code) OU accès dérogatoire )
create or replace function public.my_clearance() returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select clearance from profiles where id = auth.uid() and active), -1);
$$;

create or replace function public.can_read_document(p_doc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from documents d
    join profiles p on p.id = auth.uid() and p.active
    where d.id = p_doc
      and (
        p.role = 'gm'
        or (
          d.published and (
            (p.clearance >= d.clearance and not d.locked)
            or exists (select 1 from document_unlocks u where u.document_id = d.id and u.user_id = p.id and u.degraded = 0)
          )
        )
      )
  );
$$;

-- Synchronise documents.locked quand un code est défini/supprimé
create or replace function public.sync_doc_lock() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    update documents set locked = false where id = old.document_id;
    return old;
  end if;
  update documents set locked = (coalesce(trim(new.password),'') <> '') where id = new.document_id;
  return new;
end $$;

drop trigger if exists trg_sync_doc_lock on public.document_secrets;
create trigger trg_sync_doc_lock after insert or update or delete on public.document_secrets
for each row execute function public.sync_doc_lock();

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at = now(); return new; end $$;

drop trigger if exists trg_documents_touch on public.documents;
create trigger trg_documents_touch before update on public.documents
for each row execute function public.touch_updated_at();

-- Création du profil quand un compte de connexion est créé
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  inv public.agent_invites;
  uname text := lower(split_part(new.email, '@', 1));
begin
  select * into inv from public.agent_invites where username = uname;
  if found then
    insert into public.profiles(id, username, display_name, role, clearance, active, division, affiliation)
    values (new.id, uname, coalesce(nullif(inv.display_name,''), uname), inv.role, inv.clearance, true,
            coalesce(inv.division,''), coalesce(inv.affiliation,''))
    on conflict (id) do nothing;
    delete from public.agent_invites where username = uname;
  end if;
  -- Sans invitation : aucun profil => aucun accès au site.
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- Limite du nombre de comptes joueurs (les comptes MJ ne comptent pas).
-- Pour changer la limite : modifie le chiffre 4 ci-dessous ET MAX_AGENTS dans js/config.js.
create or replace function public.check_agent_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare max_agents int := 4;
begin
  if new.role = 'agent' and (select count(*) from profiles where role = 'agent') >= max_agents then
    raise exception 'Limite de % comptes joueurs atteinte', max_agents;
  end if;
  return new;
end $$;

drop trigger if exists trg_agent_limit on public.agent_invites;
create trigger trg_agent_limit before insert or update on public.agent_invites
for each row execute function public.check_agent_limit();

drop trigger if exists trg_agent_limit_profiles on public.profiles;
create trigger trg_agent_limit_profiles before update of role on public.profiles
for each row when (new.role = 'agent' and old.role <> 'agent')
execute function public.check_agent_limit();

-- ---------------------------------------------------------------------
-- RPC appelées par le site
-- ---------------------------------------------------------------------

-- Un agent tente un code d'accès sur un dossier
create or replace function public.unlock_document(p_doc uuid, p_password text) returns boolean
language plpgsql security definer set search_path = public as $$
declare ok boolean;
begin
  if not is_agent() then return false; end if;
  select exists(
    select 1 from document_secrets s join documents d on d.id = s.document_id
    where s.document_id = p_doc and d.published
      and coalesce(trim(s.password),'') <> ''
      and lower(trim(s.password)) = lower(trim(p_password))
  ) into ok;
  if ok then
    insert into document_unlocks(document_id, user_id, source)
    values (p_doc, auth.uid(), 'code') on conflict do nothing;
  end if;
  return ok;
end $$;

-- Un agent répond à un événement (piratage, décryptage, accusé de réception)
create or replace function public.respond_event(p_event uuid, p_success boolean, p_data jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare ev events; reward uuid;
begin
  if not is_agent() then raise exception 'non autorisé'; end if;
  select * into ev from events where id = p_event and (target is null or target = auth.uid());
  if not found then raise exception 'événement introuvable'; end if;
  insert into event_responses(event_id, user_id, success, data) values (p_event, auth.uid(), p_success, coalesce(p_data,'{}'::jsonb));
  if p_success and coalesce(ev.payload->>'reward_document','') <> '' then
    reward := (ev.payload->>'reward_document')::uuid;
    insert into document_unlocks(document_id, user_id, source)
    values (reward, auth.uid(), ev.type) on conflict do nothing;
  end if;
end $$;

-- MJ : changer le mot de passe de connexion d'un agent
create or replace function public.gm_set_password(p_user uuid, p_password text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not is_gm() then raise exception 'non autorisé'; end if;
  if length(p_password) < 6 then raise exception 'mot de passe trop court (6 caractères min.)'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now()
  where id = p_user;
end $$;

-- MJ : supprimer définitivement un agent
-- Uplink : un agent tape UPLINK_CONNECT <ip>. Renvoie l'uplink seulement si l'IP est exacte.
create or replace function public.uplink_lookup(p_ip text)
returns table (id uuid, name text, sequences int, time_limit int, error_delay int, lock_hours int, allow_solo boolean)
language sql stable security definer set search_path = public as $$
  select u.id, u.name, u.sequences, u.time_limit, u.error_delay, u.lock_hours, u.allow_solo
  from uplinks u
  where is_agent() and u.active and lower(trim(u.ip)) = lower(trim(p_ip))
  limit 1;
$$;

-- Taux de perte de données selon les erreurs commises pendant l'uplink
create or replace function public.uplink_loss(p_errors int, p_clean int) returns numeric
language sql immutable as $$
  select case when coalesce(p_errors, 0) <= coalesce(p_clean, 0) then 0::numeric
              else least(0.6, 0.15 + 0.1 * (p_errors - p_clean - 1)) end;
$$;

-- Corrompt un texte : une partie des mots est remplacée par des blocs illisibles (déterministe)
create or replace function public.fra_corrupt(p_text text, p_ratio numeric, p_seed text) returns text
language plpgsql immutable as $$
declare res text := ''; tok text; i int := 0;
begin
  if p_text is null or coalesce(p_ratio, 0) <= 0 then return p_text; end if;
  for tok in select m[1] from regexp_matches(p_text, '([[:alnum:]]+|[^[:alnum:]]+)', 'g') as m loop
    i := i + 1;
    if tok ~ '^[[:alnum:]]' and length(tok) > 2
       and ((hashtext(p_seed || ':' || i) & 1023) / 1024.0) < p_ratio then
      res := res || repeat('░', length(tok));
    else
      res := res || tok;
    end if;
  end loop;
  return res;
end $$;

-- Meilleure réussite d'un agent sur un uplink (nombre d'erreurs), null si jamais réussi
create or replace function public.uplink_best(p_uplink uuid) returns int
language sql stable security definer set search_path = public as $$
  select min(errors) from uplink_runs where uplink_id = p_uplink and user_id = auth.uid() and success;
$$;

-- Session distante : fichiers et opérations du serveur, seulement après une réussite
create or replace function public.uplink_remote(p_uplink uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u uplinks; best int; loss numeric; d documents; deg int;
begin
  if not is_agent() then return null; end if;
  select * into u from uplinks where id = p_uplink and active;
  if not found then return null; end if;
  best := uplink_best(p_uplink);
  if best is null then return null; end if;
  loss := uplink_loss(best, u.clean_errors);
  if u.reward_document is not null then
    select * into d from documents where id = u.reward_document;
    select degraded into deg from document_unlocks where document_id = u.reward_document and user_id = auth.uid();
  end if;
  return jsonb_build_object(
    'integrity', round(100 - loss * 100),
    'files', coalesce((select jsonb_agg(jsonb_build_object(
        'name', upper(f->>'name'),
        'body', fra_corrupt(coalesce(f->>'body', ''), loss, p_uplink::text || ':' || (f->>'name')))
        order by ord)
      from jsonb_array_elements(u.files) with ordinality as x(f, ord)), '[]'::jsonb),
    'actions', coalesce((select jsonb_agg(jsonb_build_object(
        'cmd', upper(a->>'cmd'),
        'description', coalesce(a->>'description', ''),
        'once', coalesce((a->>'once')::boolean, false),
        'used', coalesce((a->>'once')::boolean, false)
                and exists (select 1 from uplink_action_log l where l.uplink_id = p_uplink and upper(l.cmd) = upper(a->>'cmd')))
        order by ord)
      from jsonb_array_elements(u.actions) with ordinality as x(a, ord)), '[]'::jsonb),
    'reward', case when d.id is null then null else jsonb_build_object('code', d.code, 'title', d.title, 'degraded', coalesce(deg, 0)) end
  );
end $$;

-- Exécution d'une opération distante (porte, caméras…) : journalisée et signalée au MJ
create or replace function public.uplink_action(p_uplink uuid, p_cmd text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uplinks; a jsonb;
begin
  if not is_agent() then raise exception 'non autorisé'; end if;
  select * into u from uplinks where id = p_uplink and active;
  if not found or uplink_best(p_uplink) is null then
    return jsonb_build_object('ok', false, 'reason', 'denied');
  end if;
  select x into a from jsonb_array_elements(u.actions) x where upper(x->>'cmd') = upper(trim(p_cmd)) limit 1;
  if a is null then return jsonb_build_object('ok', false, 'reason', 'unknown'); end if;
  if coalesce((a->>'once')::boolean, false)
     and exists (select 1 from uplink_action_log l where l.uplink_id = p_uplink and upper(l.cmd) = upper(a->>'cmd')) then
    return jsonb_build_object('ok', false, 'reason', 'used');
  end if;
  insert into uplink_action_log(uplink_id, user_id, cmd) values (p_uplink, auth.uid(), upper(a->>'cmd'));
  return jsonb_build_object('ok', true, 'response', coalesce(a->>'response', ''));
end $$;

-- Dossier récupéré mais corrompu : version illisible en partie, générée côté serveur
create or replace function public.read_recovered_document(p_doc uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare deg int; c document_contents;
begin
  select degraded into deg from document_unlocks u
    join documents d on d.id = u.document_id and d.published
    where u.document_id = p_doc and u.user_id = auth.uid() and u.degraded > 0;
  if deg is null then return null; end if;
  select * into c from document_contents where document_id = p_doc;
  return jsonb_build_object(
    'integrity', 100 - deg,
    'summary', fra_corrupt(coalesce(c.summary, ''), deg / 100.0, p_doc::text || ':s'),
    'body', fra_corrupt(coalesce(c.body, ''), deg / 100.0, p_doc::text || ':b'));
end $$;

-- Uplink terminé : historique, récompense en cas de réussite, verrouillage en cas d'échec
create or replace function public.uplink_finish(p_uplink uuid, p_success boolean, p_role text,
  p_partner uuid default null, p_errors int default 0, p_seconds int default 0)
returns void language plpgsql security definer set search_path = public as $$
declare u uplinks;
begin
  if not is_agent() then raise exception 'non autorisé'; end if;
  select * into u from uplinks where id = p_uplink;
  if not found then raise exception 'uplink introuvable'; end if;
  insert into uplink_runs(uplink_id, user_id, partner, role, success, errors, seconds)
  values (p_uplink, auth.uid(), p_partner, coalesce(p_role, ''), p_success, coalesce(p_errors, 0), coalesce(p_seconds, 0));
  if p_success then
    if u.reward_document is not null then
      -- trop d'erreurs : le dossier est récupéré en partie corrompu ; une meilleure tentative l'améliore
      insert into document_unlocks(document_id, user_id, source, degraded)
      values (u.reward_document, auth.uid(), 'uplink', round(uplink_loss(p_errors, u.clean_errors) * 100))
      on conflict (document_id, user_id) do update set degraded = least(document_unlocks.degraded, excluded.degraded);
    end if;
  elsif u.lock_hours > 0 then
    -- le MJ n'est jamais verrouillé
    update profiles set console_locked_until = now() + make_interval(hours => u.lock_hours)
    where id in (auth.uid(), p_partner) and role = 'agent';
  end if;
end $$;

create or replace function public.gm_delete_agent(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_gm() then raise exception 'non autorisé'; end if;
  if p_user = auth.uid() then raise exception 'impossible de supprimer son propre compte'; end if;
  delete from auth.users where id = p_user;
end $$;

revoke execute on function public.gm_set_password(uuid, text) from anon;
revoke execute on function public.gm_delete_agent(uuid) from anon;

-- ---------------------------------------------------------------------
-- DROITS D'ACCÈS DE L'API (nécessaire sur les projets récents où les
-- nouvelles tables ne sont pas exposées automatiquement)
-- ---------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on all functions in schema public to anon, authenticated;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;

-- ---------------------------------------------------------------------
-- SÉCURITÉ (Row Level Security)
-- ---------------------------------------------------------------------

alter table public.profiles          enable row level security;
alter table public.agent_invites     enable row level security;
alter table public.documents         enable row level security;
alter table public.document_contents enable row level security;
alter table public.document_secrets  enable row level security;
alter table public.document_unlocks  enable row level security;
alter table public.attachments       enable row level security;
alter table public.events            enable row level security;
alter table public.event_responses   enable row level security;
alter table public.map_markers       enable row level security;
alter table public.uplinks           enable row level security;
alter table public.uplink_runs       enable row level security;
alter table public.uplink_action_log enable row level security;

do $$
declare r record;
begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public' and policyname like 'fra_%' loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- profiles
create policy fra_profiles_read  on public.profiles for select using (id = auth.uid() or is_gm());
create policy fra_profiles_write on public.profiles for update using (is_gm()) with check (is_gm());
create policy fra_profiles_del   on public.profiles for delete using (is_gm());

-- invitations
create policy fra_invites_all on public.agent_invites for all using (is_gm()) with check (is_gm());

-- documents
create policy fra_docs_read on public.documents for select
  using (is_gm() or (is_agent() and published and (listed or can_read_document(id)
    or exists (select 1 from document_unlocks u where u.document_id = documents.id and u.user_id = auth.uid()))));
create policy fra_docs_write on public.documents for all using (is_gm()) with check (is_gm());

-- contenus
create policy fra_contents_read on public.document_contents for select using (can_read_document(document_id));
create policy fra_contents_write on public.document_contents for all using (is_gm()) with check (is_gm());

-- codes
create policy fra_secrets_all on public.document_secrets for all using (is_gm()) with check (is_gm());

-- accès dérogatoires
create policy fra_unlocks_read on public.document_unlocks for select using (user_id = auth.uid() or is_gm());
create policy fra_unlocks_write on public.document_unlocks for all using (is_gm()) with check (is_gm());

-- pièces jointes
create policy fra_att_read on public.attachments for select
  using (is_gm() or (document_id is not null and can_read_document(document_id)));
create policy fra_att_write on public.attachments for all using (is_gm()) with check (is_gm());

-- événements
create policy fra_events_read on public.events for select
  using (is_gm() or (is_agent() and (target is null or target = auth.uid())));
create policy fra_events_write on public.events for all using (is_gm()) with check (is_gm());

-- réponses
create policy fra_resp_read on public.event_responses for select using (user_id = auth.uid() or is_gm());
create policy fra_resp_write on public.event_responses for delete using (is_gm());

-- marqueurs du globe : visibles si publiés et niveau suffisant
create policy fra_markers_read on public.map_markers for select
  using (is_gm() or (published and clearance <= my_clearance()));
create policy fra_markers_write on public.map_markers for all using (is_gm()) with check (is_gm());

-- uplinks : MJ uniquement (les agents passent par uplink_lookup)
create policy fra_uplinks_all on public.uplinks for all using (is_gm()) with check (is_gm());
create policy fra_runs_read on public.uplink_runs for select using (is_gm() or user_id = auth.uid());
create policy fra_runs_del on public.uplink_runs for delete using (is_gm());
create policy fra_actlog_read on public.uplink_action_log for select using (is_gm() or user_id = auth.uid());
create policy fra_actlog_del on public.uplink_action_log for delete using (is_gm());

-- ---------------------------------------------------------------------
-- STOCKAGE DES FICHIERS (bucket privé "fra")
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public) values ('fra', 'fra', false)
on conflict (id) do nothing;

drop policy if exists fra_storage_read   on storage.objects;
drop policy if exists fra_storage_insert on storage.objects;
drop policy if exists fra_storage_update on storage.objects;
drop policy if exists fra_storage_delete on storage.objects;

create policy fra_storage_read on storage.objects for select using (
  bucket_id = 'fra' and (
    public.is_gm()
    or (storage.objects.name like 'portraits/%' and public.is_agent())
    or exists (
      select 1 from public.attachments a
      where a.storage_path = storage.objects.name
        and a.document_id is not null
        and public.can_read_document(a.document_id)
    )
  )
);
create policy fra_storage_insert on storage.objects for insert with check (bucket_id = 'fra' and public.is_gm());
create policy fra_storage_update on storage.objects for update using (bucket_id = 'fra' and public.is_gm());
create policy fra_storage_delete on storage.objects for delete using (bucket_id = 'fra' and public.is_gm());

-- ---------------------------------------------------------------------
-- TEMPS RÉEL
-- ---------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['events','event_responses','documents','profiles','document_unlocks','attachments','map_markers','uplink_runs','uplink_action_log'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- COMPTE MJ
-- Identifiant MJ : helmann.solomon  ->  e-mail helmann.solomon@fra.gov
-- Ensuite crée l'utilisateur dans Authentication > Users > Add user
-- avec cet e-mail (voir README).
-- ---------------------------------------------------------------------

insert into public.agent_invites(username, display_name, role, clearance, division, affiliation)
values ('helmann.solomon', 'Directeur Solomon', 'gm', 5, 'DIR', 'Nommé par le Président des États-Unis')
on conflict (username) do nothing;

-- =====================================================================
--  v7 : rattachement des dossiers aux fiches (aberrations, groupes d'intérêt)
-- =====================================================================
alter table public.documents add column if not exists related uuid[] not null default '{}';
create index if not exists documents_related_idx on public.documents using gin (related);
notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------
-- v8 : fiches personnelles des agents (voir aussi dossier_install.sql)
-- ---------------------------------------------------------------------
create table if not exists public.agent_dossiers (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  data       jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.agent_dossiers enable row level security;

-- Seul le MJ lit et écrit directement la table.
drop policy if exists fra_dossiers_gm on public.agent_dossiers;
create policy fra_dossiers_gm on public.agent_dossiers for all using (is_gm()) with check (is_gm());

-- Le joueur lit SA fiche par cette fonction : les lignes au-dessus de son
-- habilitation lui arrivent vides (seule leur longueur est transmise),
-- le texte caché ne quitte donc jamais le serveur.
create or replace function public.my_dossier() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(e.key,
           case when coalesce((e.value->>'lvl')::int, 0) <= my_clearance()
                then jsonb_build_object('v', e.value->'v', 'lvl', coalesce((e.value->>'lvl')::int, 0))
                else jsonb_build_object('redacted', true, 'lvl', (e.value->>'lvl')::int, 'len', length(coalesce(e.value->>'v', '')))
           end), '{}'::jsonb)
  from agent_dossiers d, jsonb_each(d.data) e
  where d.user_id = auth.uid() and coalesce(e.value->>'v', '') <> '';
$$;
revoke all on function public.my_dossier() from public, anon;
grant execute on function public.my_dossier() to authenticated;

notify pgrst, 'reload schema';
