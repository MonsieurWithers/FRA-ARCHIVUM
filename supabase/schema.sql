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
            or exists (select 1 from document_unlocks u where u.document_id = d.id and u.user_id = p.id)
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
  using (is_gm() or (is_agent() and published and (listed or can_read_document(id))));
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
    public.is_gm() or exists (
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
  foreach t in array array['events','event_responses','documents','profiles','document_unlocks','attachments'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- COMPTE MJ
-- Change "directeur" ci-dessous si tu veux un autre identifiant MJ.
-- Ensuite crée l'utilisateur dans Authentication > Users > Add user
-- avec l'e-mail  directeur@fra.example.com  (voir README).
-- ---------------------------------------------------------------------

insert into public.agent_invites(username, display_name, role, clearance, division, affiliation)
values ('directeur', 'Directeur', 'gm', 5, 'DIR', 'Nommé par le Président des États-Unis')
on conflict (username) do nothing;
