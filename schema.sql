-- GRASP Home Rehab Cloud v1 schema (Supabase PostgreSQL)
-- Review with your hospital IT/security and privacy teams before real patient data.

create extension if not exists pgcrypto;

do $$ begin
  create type public.app_role as enum ('therapist','patient');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.activity_kind as enum ('grasp','extra');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.task_status as enum ('unreported','done','partial','not_done');
exception when duplicate_object then null; end $$;

create table if not exists public.clinics (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  timezone text not null default 'Asia/Taipei',
  created_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  clinic_id uuid not null references public.clinics(id),
  role public.app_role not null,
  display_name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.patients (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  auth_user_id uuid not null unique references auth.users(id) on delete restrict,
  account_code text not null unique,
  display_name text not null,
  grasp_level smallint check (grasp_level is null or grasp_level between 1 and 3),
  brunnstrom_stage text not null default '',
  other_assessment text not null default '',
  safety_notes text not null default '',
  plan_name text not null default '個別化居家方案',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.grasp_activities (
  id text primary key,
  clinic_id uuid not null references public.clinics(id),
  section smallint not null check(section between 1 and 5),
  name text not null,
  instruction text not null default '',
  video_url text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.extra_activity_library (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  name text not null,
  category text not null default '額外居家活動',
  instruction text not null default '',
  video_url text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.patient_plan_items (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  patient_id uuid not null references public.patients(id) on delete cascade,
  kind public.activity_kind not null,
  activity_id text not null,
  repetitions integer,
  sets integer,
  note text not null default '',
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(patient_id, kind, activity_id),
  check ((repetitions is null and sets is null) or (repetitions > 0 and sets > 0))
);

create table if not exists public.plan_templates (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  name text not null,
  description text not null default '',
  content jsonb not null default '[]'::jsonb check (jsonb_typeof(content) = 'array'),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.daily_tasks (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  patient_id uuid not null references public.patients(id) on delete cascade,
  task_date date not null,
  task_key text not null,
  kind public.activity_kind not null,
  activity_id text not null,
  name text not null,
  section smallint,
  repetitions integer,
  sets integer,
  note text not null default '',
  instruction text not null default '',
  video_url text,
  sort_order integer not null default 0,
  status public.task_status not null default 'unreported',
  reported_at timestamptz,
  reported_by uuid references auth.users(id),
  reporter_role public.app_role,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(patient_id, task_date, task_key),
  check ((repetitions is null and sets is null) or (repetitions > 0 and sets > 0))
);

create table if not exists public.audit_logs (
  id bigint generated always as identity primary key,
  clinic_id uuid not null references public.clinics(id),
  actor_user_id uuid references auth.users(id),
  entity_type text not null,
  entity_id text not null,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_patients_clinic on public.patients(clinic_id, is_active);
create index if not exists idx_plan_items_patient on public.patient_plan_items(patient_id, is_active, sort_order);
create index if not exists idx_daily_tasks_patient_date on public.daily_tasks(patient_id, task_date, sort_order);
create index if not exists idx_templates_clinic on public.plan_templates(clinic_id, name);
create index if not exists idx_audit_clinic_created on public.audit_logs(clinic_id, created_at desc);

create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = public
as $$ begin new.updated_at = now(); return new; end $$;

do $$ declare t text; begin
  foreach t in array array['patients','grasp_activities','extra_activity_library','patient_plan_items','plan_templates','daily_tasks'] loop
    execute format('drop trigger if exists %I on public.%I', 'trg_'||t||'_updated_at', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()', 'trg_'||t||'_updated_at', t);
  end loop;
end $$;

-- Helper functions are SECURITY DEFINER to avoid recursive RLS lookups on profiles/patients.
create or replace function public.my_clinic_id()
returns uuid language sql stable security definer set search_path = public
as $$ select clinic_id from public.profiles where id = auth.uid() and is_active = true limit 1 $$;

create or replace function public.is_therapist()
returns boolean language sql stable security definer set search_path = public
as $$ select exists(select 1 from public.profiles where id = auth.uid() and role = 'therapist' and is_active = true) $$;

create or replace function public.can_access_patient(p_patient_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists(
    select 1 from public.patients p
    where p.id = p_patient_id and p.is_active = true
      and ((p.auth_user_id = auth.uid() and exists(select 1 from public.profiles pr where pr.id = auth.uid() and pr.role = 'patient' and pr.is_active = true)) or (p.clinic_id = public.my_clinic_id() and public.is_therapist()))
  )
$$;

-- Ensure today's tasks exist for the logged-in patient. Task data is snapshotted once per day.
create or replace function public.ensure_my_daily_tasks()
returns integer language plpgsql security definer set search_path = public
as $$
declare
  v_patient public.patients%rowtype;
  v_date date := (timezone('Asia/Taipei', now()))::date;
  v_count integer := 0;
begin
  if public.is_therapist() then raise exception 'Patient account required'; end if;
  if not exists(select 1 from public.profiles where id=auth.uid() and role='patient' and is_active=true) then raise exception 'Active patient account required'; end if;
  select * into v_patient from public.patients where auth_user_id = auth.uid() and is_active = true limit 1;
  if not found then raise exception 'Patient profile not found'; end if;
  -- Do not mix a newly edited plan into a date that already has a task snapshot.
  if exists(select 1 from public.daily_tasks where patient_id=v_patient.id and task_date=v_date) then return 0; end if;

  insert into public.daily_tasks (
    clinic_id, patient_id, task_date, task_key, kind, activity_id, name, section,
    repetitions, sets, note, instruction, video_url, sort_order
  )
  select
    v_patient.clinic_id, v_patient.id, v_date,
    pi.kind::text || ':' || pi.activity_id,
    pi.kind, pi.activity_id,
    coalesce(ga.name, el.name, '已停用活動'),
    case when pi.kind = 'grasp' then ga.section else null end,
    pi.repetitions, pi.sets, pi.note,
    coalesce(ga.instruction, el.instruction, ''),
    coalesce(ga.video_url, el.video_url), pi.sort_order
  from public.patient_plan_items pi
  left join public.grasp_activities ga
    on pi.kind = 'grasp' and ga.id = pi.activity_id and ga.clinic_id = v_patient.clinic_id and ga.is_active = true
  left join public.extra_activity_library el
    on pi.kind = 'extra' and el.id::text = pi.activity_id and el.clinic_id = v_patient.clinic_id and el.is_active = true
  where pi.patient_id = v_patient.id and pi.is_active = true
    and ((pi.kind = 'grasp' and ga.id is not null) or (pi.kind = 'extra' and el.id is not null))
  on conflict (patient_id, task_date, task_key) do nothing;

  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- Atomic plan replacement. It only changes the ongoing plan; already-created daily snapshots remain unchanged.
create or replace function public.save_patient_plan(p_patient_id uuid, p_items jsonb)
returns integer language plpgsql security definer set search_path = public
as $$
declare
  v_patient public.patients%rowtype;
  v_item jsonb;
  v_kind public.activity_kind;
  v_activity_id text;
  v_reps integer;
  v_sets integer;
  v_note text;
  v_sort integer := 0;
  v_count integer := 0;
  v_today date := (timezone('Asia/Taipei', now()))::date;
begin
  if not public.is_therapist() or not public.can_access_patient(p_patient_id) then
    raise exception 'Not authorized to manage this patient';
  end if;
  if jsonb_typeof(p_items) <> 'array' then raise exception 'Plan items must be a JSON array'; end if;
  select * into v_patient from public.patients where id = p_patient_id;
  delete from public.patient_plan_items where patient_id = p_patient_id;

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_kind := (v_item->>'kind')::public.activity_kind;
    v_activity_id := v_item->>'activity_id';
    v_reps := nullif(v_item->>'repetitions','')::integer;
    v_sets := nullif(v_item->>'sets','')::integer;
    v_note := coalesce(v_item->>'note','');
    if (v_reps is null) <> (v_sets is null) then raise exception 'Repetitions and sets must both be filled or both be empty'; end if;
    if v_reps is not null and (v_reps < 1 or v_sets < 1) then raise exception 'Repetitions and sets must be positive'; end if;
    if v_kind = 'grasp' and not exists(select 1 from public.grasp_activities where id=v_activity_id and clinic_id=v_patient.clinic_id and is_active=true) then
      raise exception 'GRASP activity does not exist or is inactive';
    elsif v_kind = 'extra' and not exists(select 1 from public.extra_activity_library where id::text=v_activity_id and clinic_id=v_patient.clinic_id and is_active=true) then
      raise exception 'Extra activity does not exist or is inactive';
    end if;
    insert into public.patient_plan_items(clinic_id,patient_id,kind,activity_id,repetitions,sets,note,sort_order)
    values(v_patient.clinic_id,p_patient_id,v_kind,v_activity_id,v_reps,v_sets,v_note,v_sort);
    v_sort := v_sort + 1;
    v_count := v_count + 1;
  end loop;

  -- If today's snapshot does not exist yet (e.g. a new patient or first plan was assigned after 00:05),
  -- create it now. If today's snapshot already exists, preserve it and all reports unchanged.
  if not exists(select 1 from public.daily_tasks where patient_id = p_patient_id and task_date = v_today) then
    insert into public.daily_tasks (
      clinic_id, patient_id, task_date, task_key, kind, activity_id, name, section,
      repetitions, sets, note, instruction, video_url, sort_order
    )
    select
      v_patient.clinic_id, v_patient.id, v_today,
      pi.kind::text || ':' || pi.activity_id,
      pi.kind, pi.activity_id,
      coalesce(ga.name, el.name, '已停用活動'),
      case when pi.kind = 'grasp' then ga.section else null end,
      pi.repetitions, pi.sets, pi.note,
      coalesce(ga.instruction, el.instruction, ''),
      coalesce(ga.video_url, el.video_url), pi.sort_order
    from public.patient_plan_items pi
    left join public.grasp_activities ga
      on pi.kind = 'grasp' and ga.id = pi.activity_id and ga.clinic_id = v_patient.clinic_id and ga.is_active = true
    left join public.extra_activity_library el
      on pi.kind = 'extra' and el.id::text = pi.activity_id and el.clinic_id = v_patient.clinic_id and el.is_active = true
    where pi.patient_id = v_patient.id and pi.is_active = true
      and ((pi.kind = 'grasp' and ga.id is not null) or (pi.kind = 'extra' and el.id is not null))
    on conflict (patient_id, task_date, task_key) do nothing;
  end if;

  insert into public.audit_logs(clinic_id,actor_user_id,entity_type,entity_id,action,details)
  values(v_patient.clinic_id,auth.uid(),'patient_plan',p_patient_id::text,'replace',jsonb_build_object('item_count',v_count));
  return v_count;
end $$;



-- Generate a full day's task snapshot for every active patient, including people who do not open the website.
-- Schedule this function with Supabase Cron at 16:05 UTC (00:05 Asia/Taipei).
create or replace function public.generate_daily_tasks_for_active_patients(
  p_date date default (timezone('Asia/Taipei', now()))::date
)
returns integer language plpgsql security definer set search_path = public
as $$
declare
  v_count integer := 0;
begin
  insert into public.daily_tasks (
    clinic_id, patient_id, task_date, task_key, kind, activity_id, name, section,
    repetitions, sets, note, instruction, video_url, sort_order
  )
  select
    p.clinic_id, p.id, p_date,
    pi.kind::text || ':' || pi.activity_id,
    pi.kind, pi.activity_id,
    coalesce(ga.name, el.name, '已停用活動'),
    case when pi.kind = 'grasp' then ga.section else null end,
    pi.repetitions, pi.sets, pi.note,
    coalesce(ga.instruction, el.instruction, ''),
    coalesce(ga.video_url, el.video_url), pi.sort_order
  from public.patients p
  join public.patient_plan_items pi on pi.patient_id = p.id and pi.is_active = true
  left join public.grasp_activities ga
    on pi.kind = 'grasp' and ga.id = pi.activity_id and ga.clinic_id = p.clinic_id and ga.is_active = true
  left join public.extra_activity_library el
    on pi.kind = 'extra' and el.id::text = pi.activity_id and el.clinic_id = p.clinic_id and el.is_active = true
  where p.is_active = true
    and not exists(select 1 from public.daily_tasks dt where dt.patient_id=p.id and dt.task_date=p_date)
    and ((pi.kind = 'grasp' and ga.id is not null) or (pi.kind = 'extra' and el.id is not null))
  on conflict (patient_id, task_date, task_key) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- The patient can update only the status column. The trigger writes timestamp and actor.
create or replace function public.set_daily_report_metadata()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.status is distinct from old.status then
    new.reported_at := now();
    new.reported_by := auth.uid();
    select role into new.reporter_role from public.profiles where id = auth.uid();
    insert into public.audit_logs(clinic_id,actor_user_id,entity_type,entity_id,action,details)
    values(new.clinic_id,auth.uid(),'daily_task',new.id::text,'report_status',jsonb_build_object('status',new.status,'task_date',new.task_date));
  end if;
  return new;
end $$;

drop trigger if exists trg_daily_task_report_metadata on public.daily_tasks;
create trigger trg_daily_task_report_metadata before update of status on public.daily_tasks
for each row execute function public.set_daily_report_metadata();

-- Enable RLS on all tables exposed through the Data API.
alter table public.profiles enable row level security;
alter table public.patients enable row level security;
alter table public.grasp_activities enable row level security;
alter table public.extra_activity_library enable row level security;
alter table public.patient_plan_items enable row level security;
alter table public.plan_templates enable row level security;
alter table public.daily_tasks enable row level security;
alter table public.audit_logs enable row level security;
alter table public.clinics enable row level security;

-- Remove broad defaults; then grant only what the app uses.
revoke all on public.clinics, public.profiles, public.patients, public.grasp_activities,
  public.extra_activity_library, public.patient_plan_items, public.plan_templates,
  public.daily_tasks, public.audit_logs from anon, authenticated;

grant select on public.profiles to authenticated;
grant select on public.patients to authenticated;
grant update (grasp_level, brunnstrom_stage, other_assessment, safety_notes, plan_name, display_name)
  on public.patients to authenticated;
grant select, insert, update on public.grasp_activities to authenticated;
grant select, insert, update on public.extra_activity_library to authenticated;
grant select on public.patient_plan_items to authenticated;
grant select, insert, update, delete on public.plan_templates to authenticated;
grant select on public.daily_tasks to authenticated;
grant update (status) on public.daily_tasks to authenticated;
grant select on public.audit_logs to authenticated;

drop policy if exists profiles_select_self on public.profiles;
create policy profiles_select_self on public.profiles for select to authenticated
  using (id = auth.uid());

drop policy if exists patients_select_scoped on public.patients;
create policy patients_select_scoped on public.patients for select to authenticated
  using ((auth_user_id = auth.uid() and is_active = true and exists(select 1 from public.profiles pr where pr.id = auth.uid() and pr.role = 'patient' and pr.is_active = true)) or (clinic_id = public.my_clinic_id() and public.is_therapist()));
drop policy if exists patients_update_therapist on public.patients;
create policy patients_update_therapist on public.patients for update to authenticated
  using (clinic_id = public.my_clinic_id() and public.is_therapist())
  with check (clinic_id = public.my_clinic_id() and public.is_therapist());

drop policy if exists grasp_select_clinic on public.grasp_activities;
create policy grasp_select_clinic on public.grasp_activities for select to authenticated using (clinic_id = public.my_clinic_id() and public.is_therapist());
drop policy if exists grasp_manage_therapist on public.grasp_activities;
create policy grasp_manage_therapist on public.grasp_activities for all to authenticated
  using (clinic_id = public.my_clinic_id() and public.is_therapist())
  with check (clinic_id = public.my_clinic_id() and public.is_therapist());

drop policy if exists extra_select_clinic on public.extra_activity_library;
create policy extra_select_clinic on public.extra_activity_library for select to authenticated using (clinic_id = public.my_clinic_id() and public.is_therapist());
drop policy if exists extra_manage_therapist on public.extra_activity_library;
create policy extra_manage_therapist on public.extra_activity_library for all to authenticated
  using (clinic_id = public.my_clinic_id() and public.is_therapist())
  with check (clinic_id = public.my_clinic_id() and public.is_therapist());

drop policy if exists plan_items_select_therapist on public.patient_plan_items;
create policy plan_items_select_therapist on public.patient_plan_items for select to authenticated
  using (public.is_therapist() and clinic_id = public.my_clinic_id());

drop policy if exists templates_select_therapist on public.plan_templates;
create policy templates_select_therapist on public.plan_templates for select to authenticated
  using (clinic_id = public.my_clinic_id() and public.is_therapist());
drop policy if exists templates_insert_therapist on public.plan_templates;
create policy templates_insert_therapist on public.plan_templates for insert to authenticated
  with check (clinic_id = public.my_clinic_id() and public.is_therapist() and created_by = auth.uid());
drop policy if exists templates_update_therapist on public.plan_templates;
create policy templates_update_therapist on public.plan_templates for update to authenticated
  using (clinic_id = public.my_clinic_id() and public.is_therapist())
  with check (clinic_id = public.my_clinic_id() and public.is_therapist());
drop policy if exists templates_delete_therapist on public.plan_templates;
create policy templates_delete_therapist on public.plan_templates for delete to authenticated
  using (clinic_id = public.my_clinic_id() and public.is_therapist());

drop policy if exists tasks_select_scoped on public.daily_tasks;
create policy tasks_select_scoped on public.daily_tasks for select to authenticated
  using (public.can_access_patient(patient_id));
drop policy if exists tasks_update_patient_status on public.daily_tasks;
create policy tasks_update_patient_status on public.daily_tasks for update to authenticated
  using (exists(select 1 from public.patients p join public.profiles pr on pr.id = p.auth_user_id where p.id = patient_id and p.auth_user_id = auth.uid() and p.is_active = true and pr.is_active = true and pr.role = 'patient'))
  with check (exists(select 1 from public.patients p join public.profiles pr on pr.id = p.auth_user_id where p.id = patient_id and p.auth_user_id = auth.uid() and p.is_active = true and pr.is_active = true and pr.role = 'patient'));

drop policy if exists audit_select_therapist on public.audit_logs;
create policy audit_select_therapist on public.audit_logs for select to authenticated
  using (clinic_id = public.my_clinic_id() and public.is_therapist());

revoke all on function public.my_clinic_id() from public, anon;
revoke all on function public.is_therapist() from public, anon;
revoke all on function public.can_access_patient(uuid) from public, anon;
revoke all on function public.ensure_my_daily_tasks() from public, anon;
revoke all on function public.generate_daily_tasks_for_active_patients(date) from public, anon, authenticated;
revoke all on function public.save_patient_plan(uuid,jsonb) from public, anon;
grant execute on function public.my_clinic_id() to authenticated;
grant execute on function public.is_therapist() to authenticated;
grant execute on function public.can_access_patient(uuid) to authenticated;
grant execute on function public.ensure_my_daily_tasks() to authenticated;
grant execute on function public.save_patient_plan(uuid,jsonb) to authenticated;

-- Add the tables used by live updates to Supabase Realtime if not already present.
do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='daily_tasks') then
      alter publication supabase_realtime add table public.daily_tasks;
    end if;
    if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='patients') then
      alter publication supabase_realtime add table public.patients;
    end if;
    if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='patient_plan_items') then
      alter publication supabase_realtime add table public.patient_plan_items;
    end if;
  end if;
end $$;

-- Do not seed official GRASP content. Bootstrap script creates 34 clearly-labelled placeholders.
