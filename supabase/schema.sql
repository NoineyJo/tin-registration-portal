-- =====================================================================
--  PNG IRC – TIN Registration Portal : database schema (Supabase / Postgres)
--  Run this whole file once in Supabase -> SQL Editor -> New query -> Run.
--  It is safe to re-run: objects are created "if not exists" / replaced.
-- =====================================================================
--  Design
--   * The public (anon key) can NOT read or change any table directly.
--     Applicants only call 4 narrow functions: submit_application,
--     attach_document, get_application_status, verify_certificate.
--   * Officers sign in (Supabase Auth) and must have an active row in
--     public.officers. They can read applications and change status only
--     through set_application_status (which enforces the workflow).
--   * A TIN + certificate is issued only by a supervisor/admin through
--     issue_tin, and (maker-checker) not by the same officer who verified
--     the application, unless the issuer is an admin.
--   * Every action is written to public.audit_log.
--   * Link to the core tax system (SIGTAS) through the bridge service: see
--     the CORE TAX SYSTEM LINK section and /bridge/README.md.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Officers (IRC staff allowed into the review dashboard)
-- ---------------------------------------------------------------------
create table if not exists public.officers (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  full_name  text not null,
  role       text not null default 'officer' check (role in ('officer','supervisor','admin')),
  office     text not null default 'IRC HEAD OFFICE',
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Number sequences
--   IMPORTANT: before go-live, set these so they cannot collide with TINs
--   already issued by IRC's core tax system, or replace next_tin() with a
--   call to that system. See docs/DEPLOYMENT.md.
-- ---------------------------------------------------------------------
create sequence if not exists public.app_ref_seq         start 1;
create sequence if not exists public.tin_individual_seq  start 100000001 maxvalue 199999999;
create sequence if not exists public.tin_enterprise_seq  start 500000001 maxvalue 599999999;
create sequence if not exists public.certificate_seq     start 130000001;

-- ---------------------------------------------------------------------
-- Applications
-- ---------------------------------------------------------------------
create table if not exists public.applications (
  id                uuid primary key default gen_random_uuid(),
  reference_no      text unique not null,
  app_type          text not null check (app_type in ('individual','non_individual')),
  reason            text,
  applicant_name    text not null,
  email             text,
  phone             text,
  data              jsonb not null,
  status            text not null default 'submitted'
                    check (status in ('submitted','under_review','info_requested','verified','rejected','issued')),
  poi_checklist     jsonb not null default '{}'::jsonb,
  internal_notes    text,
  applicant_message text,               -- shown to the applicant on the status page
  assigned_to       uuid references public.officers(user_id),
  verified_by       uuid references public.officers(user_id),
  verified_at       timestamptz,
  tin               text unique,
  certificate_no    text unique,
  cert_name         text,
  cert_address      text,
  cert_nature       text,
  cert_authority    text,
  issued_by         uuid references public.officers(user_id),
  issued_at         timestamptz,
  submitted_at      timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists applications_status_idx on public.applications(status, submitted_at desc);

create table if not exists public.application_documents (
  id             uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications(id) on delete cascade,
  doc_type       text not null,
  storage_path   text not null unique,
  file_name      text not null,
  mime_type      text,
  size_bytes     integer,
  uploaded_at    timestamptz not null default now()
);

create table if not exists public.audit_log (
  id             bigserial primary key,
  application_id uuid references public.applications(id) on delete cascade,
  actor          uuid,
  actor_name     text,
  action         text not null,
  detail         jsonb,
  at             timestamptz not null default now()
);
create index if not exists audit_app_idx on public.audit_log(application_id, at);

-- ---------------------------------------------------------------------
-- CORE TAX SYSTEM LINK (SIGTAS)
--   SIGTAS stays inside the IRC network. The "core tax bridge" (folder /bridge)
--   runs on the isolated server that holds a daily extract of SIGTAS
--   registrations. It connects OUT to this database and:
--     * checks every new application for duplicates against the extract;
--     * writes the nightly batch file of approved registrations for SIGTAS;
--     * matches the next day's extract back to those applications (TIN issued).
--   Nothing in SIGTAS or the isolated server is exposed to the internet.
--   Job kinds:
--     duplicate_check – is this person / entity already registered in core? (queued on every new application)
--     register        – create the taxpayer in core and get the TIN back       (tin_source = 'core')
--     confirm_tin     – check a TIN typed in by a supervisor exists in core    (tin_source = 'manual')
-- ---------------------------------------------------------------------
create table if not exists public.integration_config (
  key   text primary key,
  value text not null
);
insert into public.integration_config (key, value) values
  ('tin_source', 'local'),           -- local  : portal numbering (TESTING ONLY)
                                     -- batch  : approved applications go to SIGTAS in the overnight batch;
                                     --          the TIN comes back in the next day's SIGTAS extract   (IRC plan)
                                     -- core   : TIN created directly in the core system through the bridge
                                     -- manual : supervisor registers in the core system and types the TIN in
  ('require_core_check', 'false'),   -- 'true' : TIN cannot be issued until the core duplicate check is clear
  ('batch_unmatched_alert_days', '2')-- flag an application not found in SIGTAS extracts after this many days
on conflict (key) do nothing;
--  Go-live:  update public.integration_config set value = 'batch' where key = 'tin_source';

create table if not exists public.core_tax_jobs (
  id             uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications(id) on delete cascade,
  kind           text not null check (kind in ('duplicate_check','register','confirm_tin')),
  status         text not null default 'queued' check (status in ('queued','processing','done','failed')),
  attempts       integer not null default 0,
  requested_by   uuid,
  result         jsonb,
  error          text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  completed_at   timestamptz
);
create index if not exists core_jobs_queue_idx on public.core_tax_jobs(status, created_at);
create index if not exists core_jobs_app_idx   on public.core_tax_jobs(application_id, created_at);

alter table public.applications drop constraint if exists applications_status_check;
alter table public.applications add constraint applications_status_check
  check (status in ('submitted','under_review','info_requested','verified','rejected','issuing','issued'));
alter table public.applications
  add column if not exists core_dup_status      text not null default 'pending'
      check (core_dup_status in ('pending','clear','possible_duplicate','error')),
  add column if not exists core_dup_matches     jsonb,
  add column if not exists core_dup_checked_at  timestamptz,
  add column if not exists core_taxpayer_ref    text,
  add column if not exists core_link_status     text,      -- registered | confirmed | mismatch | not_found | error
  add column if not exists core_last_error      text,
  add column if not exists issue_override_reason text;

-- Batch registration through SIGTAS (tin_source = 'batch'):
--   approved applications go into a nightly batch file for upload to SIGTAS;
--   the next day's SIGTAS extract is matched back to give each one its TIN.
create table if not exists public.registration_batches (
  id          uuid primary key default gen_random_uuid(),
  batch_no    text unique not null,
  status      text not null default 'exporting' check (status in ('exporting','exported','cancelled')),
  row_count   integer not null default 0,
  file_name   text,
  created_at  timestamptz not null default now(),
  exported_at timestamptz
);
create sequence if not exists public.batch_seq start 1;
alter table public.applications
  add column if not exists batch_id          uuid references public.registration_batches(id),
  add column if not exists batch_exported_at timestamptz;

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
create or replace function public.is_officer() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from officers where user_id = auth.uid() and active);
$$;

create or replace function public.officer_role() returns text
language sql stable security definer set search_path = public as $$
  select role from officers where user_id = auth.uid() and active;
$$;

create or replace function public._officer_name() returns text
language sql stable security definer set search_path = public as $$
  select full_name from officers where user_id = auth.uid();
$$;

-- Can an anonymous applicant upload into storage folder <folder>?
-- Only for an application submitted in the last 2 hours and still 'submitted'.
create or replace function public.can_upload_to(folder text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_id uuid;
begin
  begin v_id := folder::uuid; exception when others then return false; end;
  return exists (select 1 from applications
                 where id = v_id and status = 'submitted'
                   and submitted_at > now() - interval '2 hours');
end $$;

-- ---------------------------------------------------------------------
-- PUBLIC FUNCTIONS (callable with the anon key)
-- ---------------------------------------------------------------------
create or replace function public.submit_application(p_type text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_name text; v_email text; v_phone text; v_ref text; v_id uuid;
begin
  if p_type not in ('individual','non_individual') then
    raise exception 'Invalid application type';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'Invalid form data';
  end if;
  if pg_column_size(p_data) > 200000 then
    raise exception 'Form data too large';
  end if;

  if p_type = 'individual' then
    v_name  := trim(coalesce(p_data->>'last_name','') || ', ' || coalesce(p_data->>'first_name','')
                    || coalesce(' ' || nullif(p_data->>'middle_name',''), ''));
    v_email := p_data->>'email';
    v_phone := p_data->>'phone1';
    if coalesce(p_data->>'last_name','') = '' or coalesce(p_data->>'first_name','') = '' then
      raise exception 'Applicant name is required';
    end if;
  else
    v_name  := trim(coalesce(p_data->>'registered_name',''));
    v_email := p_data->>'main_contact_email';
    v_phone := p_data->>'main_contact_phone1';
    if v_name = '' then raise exception 'Registered name is required'; end if;
  end if;

  if coalesce(v_email,'') = '' then raise exception 'An e-mail address is required'; end if;
  if coalesce((p_data->>'declaration')::boolean, false) is not true then
    raise exception 'The declaration must be accepted';
  end if;

  v_ref := 'TIN' || case when p_type = 'individual' then '2' else '1' end || '-'
           || to_char(now(), 'YYYY') || '-' || lpad(nextval('app_ref_seq')::text, 6, '0');

  insert into applications (reference_no, app_type, reason, applicant_name, email, phone, data)
  values (v_ref, p_type, p_data->>'reason', v_name, lower(v_email), v_phone, p_data)
  returning id into v_id;

  insert into audit_log (application_id, action, actor_name, detail)
  values (v_id, 'submitted', 'Applicant (online)', jsonb_build_object('reference_no', v_ref));

  return jsonb_build_object('id', v_id, 'reference_no', v_ref);
end $$;

create or replace function public.attach_document(
  p_app_id uuid, p_reference text, p_path text, p_doc_type text,
  p_file_name text, p_mime text, p_size integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from applications
                 where id = p_app_id and reference_no = p_reference and status = 'submitted'
                   and submitted_at > now() - interval '2 hours') then
    raise exception 'Document upload window has closed for this application';
  end if;
  if p_path not like p_app_id::text || '/%' then
    raise exception 'Invalid document path';
  end if;
  if (select count(*) from application_documents where application_id = p_app_id) >= 25 then
    raise exception 'Too many documents';
  end if;
  insert into application_documents (application_id, doc_type, storage_path, file_name, mime_type, size_bytes)
  values (p_app_id, left(p_doc_type, 60), p_path, left(p_file_name, 200), p_mime, p_size);
end $$;

create or replace function public.get_application_status(p_reference text, p_email text)
returns table (reference_no text, app_type text, applicant_name text, status text,
               submitted_at timestamptz, updated_at timestamptz, tin text,
               certificate_no text, applicant_message text)
language sql stable security definer set search_path = public as $$
  select a.reference_no, a.app_type, a.applicant_name, a.status, a.submitted_at, a.updated_at,
         case when a.status = 'issued' then a.tin end,
         case when a.status = 'issued' then a.certificate_no end,
         case when a.status in ('info_requested','rejected','issued') then a.applicant_message end
  from applications a
  where upper(a.reference_no) = upper(trim(p_reference))
    and lower(a.email) = lower(trim(p_email));
$$;

create or replace function public.verify_certificate(p_certificate_no text)
returns table (certificate_no text, tin text, name text, issued_at timestamptz, authority text)
language sql stable security definer set search_path = public as $$
  select a.certificate_no, a.tin, a.cert_name, a.issued_at, a.cert_authority
  from applications a
  where a.certificate_no = trim(p_certificate_no) and a.status = 'issued';
$$;

-- ---------------------------------------------------------------------
-- OFFICER FUNCTIONS
-- ---------------------------------------------------------------------
create or replace function public.set_application_status(
  p_id uuid, p_status text, p_internal_note text default null,
  p_applicant_message text default null, p_checklist jsonb default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_old text; v_ok boolean;
begin
  if not is_officer() then raise exception 'Not authorised'; end if;
  select status into v_old from applications where id = p_id for update;
  if v_old is null then raise exception 'Application not found'; end if;

  v_ok := case
    when p_status = v_old                    then true      -- save notes/checklist only
    when v_old = 'submitted'      and p_status in ('under_review','rejected') then true
    when v_old = 'under_review'   and p_status in ('info_requested','verified','rejected') then true
    when v_old = 'info_requested' and p_status in ('under_review','rejected') then true
    when v_old = 'verified'       and p_status in ('under_review') then true
    when v_old = 'rejected'       and p_status = 'under_review' and officer_role() in ('supervisor','admin') then true
    else false end;
  if not v_ok then raise exception 'Cannot move application from % to %', v_old, p_status; end if;
  if v_old = 'issued' then raise exception 'Issued applications cannot be changed'; end if;
  if v_old = 'issuing' then raise exception 'This application is being registered in the core tax system'; end if;
  if p_status in ('info_requested','rejected') and p_status <> v_old and coalesce(p_applicant_message,'') = '' then
    raise exception 'A message to the applicant is required';
  end if;

  update applications set
    status            = p_status,
    poi_checklist     = coalesce(p_checklist, poi_checklist),
    internal_notes    = coalesce(p_internal_note, internal_notes),
    applicant_message = coalesce(p_applicant_message, applicant_message),
    assigned_to       = coalesce(assigned_to, auth.uid()),
    verified_by       = case when p_status = 'verified' then auth.uid()
                             when p_status = 'under_review' then null else verified_by end,
    verified_at       = case when p_status = 'verified' then now()
                             when p_status = 'under_review' then null else verified_at end,
    updated_at        = now()
  where id = p_id;

  insert into audit_log (application_id, actor, actor_name, action, detail)
  values (p_id, auth.uid(), _officer_name(),
          case when p_status = v_old then 'notes_saved' else 'status:' || p_status end,
          jsonb_strip_nulls(jsonb_build_object('from', v_old, 'to', p_status,
                             'note', p_internal_note, 'message', p_applicant_message)));
end $$;

create or replace function public.next_tin(p_type text) returns text
language sql security definer set search_path = public as $$
  -- Replace with a call to IRC's core tax system / its TIN algorithm in production.
  select case when p_type = 'individual' then nextval('tin_individual_seq')::text
              else nextval('tin_enterprise_seq')::text end;
$$;

create or replace function public.cfg(p_key text, p_default text default null) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select value from integration_config where key = p_key), p_default);
$$;

-- normalisers used for duplicate matching
create or replace function public._idnorm(t text) returns text language sql immutable as $$
  select upper(regexp_replace(coalesce(t, ''), '[^A-Za-z0-9]', '', 'g'));
$$;
create or replace function public._namekey(t text) returns text language sql immutable as $$
  select regexp_replace(regexp_replace(lower(coalesce(t, '')),
         '\m(limited|ltd|incorporated|inc|pty|the|and)\M', '', 'g'), '[^a-z0-9]', '', 'g');
$$;

-- Other applications in THIS portal for the same person / entity
create or replace function public.portal_duplicates(p_id uuid)
returns table (id uuid, reference_no text, applicant_name text, status text, tin text, matched_on text)
language plpgsql stable security definer set search_path = public as $$
declare a applications%rowtype;
begin
  if not is_officer() then raise exception 'Not authorised'; end if;
  select * into a from applications x where x.id = p_id;
  if a.id is null then return; end if;
  return query
  select * from (
    select o.id, o.reference_no, o.applicant_name, o.status, o.tin,
      case when a.app_type = 'individual' then concat_ws(', ',
          case when _idnorm(a.data->>'nid_no') <> ''      and _idnorm(o.data->>'nid_no')      = _idnorm(a.data->>'nid_no')      then 'National ID' end,
          case when _idnorm(a.data->>'passport_no') <> '' and _idnorm(o.data->>'passport_no') = _idnorm(a.data->>'passport_no') then 'Passport' end,
          case when _idnorm(a.data->>'dl_no') <> ''       and _idnorm(o.data->>'dl_no')       = _idnorm(a.data->>'dl_no')       then 'Driver''s licence' end,
          case when coalesce(a.data->>'dob','') <> '' and o.data->>'dob' = a.data->>'dob'
                and lower(trim(o.data->>'last_name'))  = lower(trim(a.data->>'last_name'))
                and lower(trim(o.data->>'first_name')) = lower(trim(a.data->>'first_name')) then 'Name + date of birth' end)
      else concat_ws(', ',
          case when _idnorm(a.data->>'extract_no') <> ''  and _idnorm(o.data->>'extract_no')  = _idnorm(a.data->>'extract_no')  then 'Company extract no.' end,
          case when _idnorm(a.data->>'cert_reg_no') <> '' and _idnorm(o.data->>'cert_reg_no') = _idnorm(a.data->>'cert_reg_no') then 'Certificate of incorporation no.' end,
          case when _namekey(a.data->>'registered_name') <> '' and _namekey(o.data->>'registered_name') = _namekey(a.data->>'registered_name') then 'Registered name' end)
      end::text as m
    from applications o
    where o.id <> a.id and o.app_type = a.app_type) d
  where d.m <> ''
  order by d.reference_no;
end $$;

-- Queue a duplicate check automatically for every new application
create or replace function public.queue_core_duplicate_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into core_tax_jobs (application_id, kind) values (new.id, 'duplicate_check');
  return new;
exception when others then
  raise warning 'queue_core_duplicate_check failed: %', sqlerrm;
  return new;
end $$;
drop trigger if exists applications_core_check on public.applications;
create trigger applications_core_check after insert on public.applications
  for each row execute function public.queue_core_duplicate_check();

-- Officer: run the core duplicate check again
create or replace function public.request_core_check(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_officer() then raise exception 'Not authorised'; end if;
  if not exists (select 1 from applications where id = p_id) then raise exception 'Application not found'; end if;
  if not exists (select 1 from core_tax_jobs where application_id = p_id and kind = 'duplicate_check'
                 and status in ('queued','processing')) then
    insert into core_tax_jobs (application_id, kind, requested_by) values (p_id, 'duplicate_check', auth.uid());
  end if;
  update applications set core_dup_status = 'pending', core_last_error = null where id = p_id;
  insert into audit_log (application_id, actor, actor_name, action)
  values (p_id, auth.uid(), _officer_name(), 'core_check_requested');
end $$;

-- Officer: state of the link (shown on the dashboard)
create or replace function public.integration_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_officer() then raise exception 'Not authorised'; end if;
  return jsonb_build_object(
    'tin_source',         cfg('tin_source', 'local'),
    'require_core_check', cfg('require_core_check', 'false') = 'true',
    'bridge_last_seen',   cfg('bridge_last_seen'),
    'bridge_info',        cfg('bridge_info'),
    'queued_jobs',        (select count(*) from core_tax_jobs where status in ('queued','processing')),
    'failed_jobs_24h',    (select count(*) from core_tax_jobs where status = 'failed' and updated_at > now() - interval '24 hours'),
    'awaiting_batch',     (select count(*) from applications where status = 'issuing' and batch_exported_at is null),
    'awaiting_extract',   (select count(*) from applications where status = 'issuing' and batch_exported_at is not null),
    'not_found',          (select count(*) from applications where status = 'issuing' and core_link_status = 'not_found'),
    'last_batch',         (select jsonb_build_object('batch_no', batch_no, 'rows', row_count, 'exported_at', exported_at)
                             from registration_batches where status = 'exported' order by exported_at desc limit 1));
end $$;

-- ---------------- bridge-only functions (service role) ----------------
create or replace function public.bridge_heartbeat(p_info jsonb default '{}'::jsonb) returns void
language sql security definer set search_path = public as $$
  insert into integration_config (key, value) values ('bridge_last_seen', now()::text), ('bridge_info', coalesce(p_info, '{}')::text)
  on conflict (key) do update set value = excluded.value;
$$;

create or replace function public.claim_core_jobs(p_limit integer default 10) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  with c as (
    update core_tax_jobs j set status = 'processing', attempts = j.attempts + 1, updated_at = now()
     where j.id in (select id from core_tax_jobs
                     where attempts < 5 and (status = 'queued'
                        or (status = 'processing' and updated_at < now() - interval '10 minutes'))
                     order by created_at limit greatest(1, least(p_limit, 50))
                     for update skip locked)
    returning j.*)
  select coalesce(jsonb_agg(jsonb_build_object(
           'job_id', c.id, 'kind', c.kind, 'attempts', c.attempts,
           'application', jsonb_build_object('id', a.id, 'reference_no', a.reference_no, 'app_type', a.app_type,
              'applicant_name', a.applicant_name, 'email', a.email, 'phone', a.phone, 'data', a.data, 'tin', a.tin,
              'cert_name', a.cert_name, 'cert_address', a.cert_address, 'cert_nature', a.cert_nature,
              'cert_authority', a.cert_authority)) order by c.created_at), '[]'::jsonb)
    into v
    from c join applications a on a.id = c.application_id;
  return v;
end $$;

create or replace function public.complete_core_job(
  p_job_id uuid, p_ok boolean, p_result jsonb default null, p_error text default null, p_retry boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare j core_tax_jobs%rowtype; a applications%rowtype; v_matches jsonb; v_tin text; v_cert text; v_other text;
begin
  select * into j from core_tax_jobs where id = p_job_id for update;
  if j.id is null or j.status <> 'processing' then return; end if;

  if not p_ok and p_retry and j.attempts < 5 then        -- temporary problem (e.g. core DB offline): try later
    update core_tax_jobs set status = 'queued', error = left(p_error, 1000), updated_at = now() where id = j.id;
    return;
  end if;

  update core_tax_jobs set status = case when p_ok then 'done' else 'failed' end, result = p_result,
         error = left(p_error, 1000), completed_at = now(), updated_at = now() where id = j.id;
  select * into a from applications where id = j.application_id for update;
  v_matches := coalesce(p_result->'matches', '[]'::jsonb);

  if j.kind = 'duplicate_check' then
    update applications set
      core_dup_status = case when not p_ok then 'error'
                             when jsonb_array_length(v_matches) > 0 then 'possible_duplicate' else 'clear' end,
      core_dup_matches = case when p_ok then v_matches else core_dup_matches end,
      core_dup_checked_at = now(),
      core_last_error = case when p_ok then null else left(p_error, 500) end
    where id = a.id;
    insert into audit_log (application_id, actor_name, action, detail)
    values (a.id, 'Core tax system', 'core_duplicate_check',
            jsonb_build_object('ok', p_ok, 'matches', jsonb_array_length(v_matches), 'error', p_error));

  elsif j.kind = 'register' then
    v_tin := regexp_replace(coalesce(p_result->>'tin', ''), '\s', '', 'g');
    if p_ok and v_tin <> '' then
      select reference_no into v_other from applications where tin = v_tin and id <> a.id;
      if v_other is not null then
        p_ok := false; p_error := 'Core system returned TIN ' || v_tin || ', which is already linked to application ' || v_other;
      end if;
    end if;
    if p_ok and v_tin <> '' and a.status = 'issuing' then
      v_cert := coalesce(nullif(p_result->>'certificate_no', ''), nextval('certificate_seq')::text);
      update applications set status = 'issued', tin = v_tin, certificate_no = v_cert,
        core_taxpayer_ref = p_result->>'core_ref', core_link_status = 'registered', core_last_error = null,
        issued_at = now(), updated_at = now(),
        applicant_message = coalesce(applicant_message || E'\n', '') ||
          'Your TIN has been issued. Collect your certificate from ' || coalesce(cert_authority, 'IRC HEAD OFFICE') || ' or check your e-mail.'
      where id = a.id;
      insert into audit_log (application_id, actor_name, action, detail)
      values (a.id, 'Core tax system', 'tin_issued',
              jsonb_build_object('tin', v_tin, 'certificate_no', v_cert, 'core_ref', p_result->>'core_ref', 'source', 'core'));
    else
      update applications set status = 'verified', updated_at = now(),
        core_last_error = coalesce(left(p_error, 500), 'The core tax system did not return a TIN'),
        core_dup_status  = case when jsonb_array_length(v_matches) > 0 then 'possible_duplicate' else core_dup_status end,
        core_dup_matches = case when jsonb_array_length(v_matches) > 0 then v_matches else core_dup_matches end
      where id = a.id and status = 'issuing';
      update core_tax_jobs set status = 'failed', error = coalesce(p_error, error) where id = j.id;
      insert into audit_log (application_id, actor_name, action, detail)
      values (a.id, 'Core tax system', 'core_registration_failed', jsonb_build_object('error', p_error));
    end if;

  elsif j.kind = 'confirm_tin' then
    update applications set
      core_link_status  = coalesce(p_result->>'outcome', case when p_ok then 'confirmed' else 'error' end),
      core_taxpayer_ref = coalesce(p_result->>'core_ref', core_taxpayer_ref),
      core_last_error   = case when p_ok then null else left(p_error, 500) end
    where id = a.id;
    insert into audit_log (application_id, actor_name, action, detail)
    values (a.id, 'Core tax system', 'core_tin_confirmed',
            jsonb_build_object('outcome', coalesce(p_result->>'outcome', 'error'), 'error', p_error));
  end if;
end $$;

-- ---------------- batch registration (bridge, service role) ----------------
create or replace function public.claim_batch_export() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_batch registration_batches%rowtype; v_apps jsonb;
begin
  -- release a claim whose file was never confirmed (bridge stopped half-way)
  update applications set batch_id = null
   where batch_id in (select id from registration_batches where status = 'exporting' and created_at < now() - interval '30 minutes');
  update registration_batches set status = 'cancelled'
   where status = 'exporting' and created_at < now() - interval '30 minutes';

  if not exists (select 1 from applications where status = 'issuing' and batch_id is null) then
    return jsonb_build_object('batch', null, 'applications', '[]'::jsonb);
  end if;
  insert into registration_batches (batch_no)
  values ('B' || to_char(now(), 'YYYYMMDD') || '-' || lpad(nextval('batch_seq')::text, 4, '0'))
  returning * into v_batch;
  update applications set batch_id = v_batch.id where status = 'issuing' and batch_id is null;

  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'reference_no', a.reference_no, 'app_type', a.app_type,
           'applicant_name', a.applicant_name, 'email', a.email, 'phone', a.phone, 'data', a.data,
           'cert_name', a.cert_name, 'cert_address', a.cert_address, 'cert_nature', a.cert_nature,
           'cert_authority', a.cert_authority, 'approved_by', o.full_name, 'approved_at', a.updated_at)
           order by a.reference_no), '[]'::jsonb)
    into v_apps
    from applications a left join officers o on o.user_id = a.issued_by
   where a.batch_id = v_batch.id;
  update registration_batches set row_count = jsonb_array_length(v_apps) where id = v_batch.id;
  return jsonb_build_object('batch', jsonb_build_object('id', v_batch.id, 'batch_no', v_batch.batch_no), 'applications', v_apps);
end $$;

create or replace function public.confirm_batch_export(p_batch_id uuid, p_file_name text) returns void
language plpgsql security definer set search_path = public as $$
declare b registration_batches%rowtype;
begin
  select * into b from registration_batches where id = p_batch_id for update;
  if b.id is null or b.status <> 'exporting' then raise exception 'Batch % is not waiting for confirmation', p_batch_id; end if;
  update registration_batches set status = 'exported', file_name = left(p_file_name, 200), exported_at = now() where id = b.id;
  update applications set batch_exported_at = now(), core_link_status = 'sent_to_sigtas', core_last_error = null
   where batch_id = b.id;
  insert into audit_log (application_id, actor_name, action, detail)
  select id, 'SIGTAS batch', 'sent_to_sigtas', jsonb_build_object('batch_no', b.batch_no, 'file', p_file_name)
    from applications where batch_id = b.id;
end $$;

create or replace function public.pending_reconciliation() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'reference_no', a.reference_no, 'app_type', a.app_type,
           'applicant_name', a.applicant_name, 'data', a.data, 'batch_no', b.batch_no,
           'batch_exported_at', a.batch_exported_at) order by a.batch_exported_at), '[]'::jsonb)
    from applications a join registration_batches b on b.id = a.batch_id
   where a.status = 'issuing' and a.batch_exported_at is not null;
$$;

create or replace function public.record_sigtas_result(
  p_app_id uuid, p_found boolean, p_tin text default null, p_certificate_no text default null,
  p_core_ref text default null, p_match text default null, p_extract_date date default current_date)
returns text language plpgsql security definer set search_path = public as $$
declare a applications%rowtype; v_tin text; v_other text; v_cert text; v_days numeric;
begin
  select * into a from applications where id = p_app_id for update;
  if a.id is null or a.status <> 'issuing' then return 'skipped'; end if;

  if p_found then
    v_tin := regexp_replace(coalesce(p_tin, ''), '\s', '', 'g');
    select reference_no into v_other from applications where tin = v_tin and id <> a.id;
    if v_tin = '' or v_other is not null then
      update applications set core_link_status = 'conflict',
        core_last_error = 'SIGTAS extract gave TIN ' || v_tin || coalesce(', already linked to ' || v_other, '') || ' – check manually'
      where id = a.id;
      return 'conflict';
    end if;
    v_cert := coalesce(nullif(trim(p_certificate_no), ''), nextval('certificate_seq')::text);
    update applications set status = 'issued', tin = v_tin, certificate_no = v_cert, issued_at = now(), updated_at = now(),
      core_taxpayer_ref = p_core_ref, core_link_status = 'registered', core_last_error = null,
      applicant_message = coalesce(applicant_message || E'\n', '') ||
        'Your TIN has been issued. Collect your certificate from ' || coalesce(cert_authority, 'IRC HEAD OFFICE') || ' or check your e-mail.'
    where id = a.id;
    insert into audit_log (application_id, actor_name, action, detail)
    values (a.id, 'SIGTAS batch', 'tin_issued', jsonb_strip_nulls(jsonb_build_object('tin', v_tin, 'certificate_no', v_cert,
            'source', 'sigtas_extract', 'matched_on', p_match, 'extract_date', p_extract_date)));
    return 'issued';
  end if;

  v_days := extract(epoch from (now() - a.batch_exported_at)) / 86400;
  update applications set
    core_last_error = 'Not yet in the SIGTAS extract of ' || to_char(p_extract_date, 'DD Mon YYYY')
                      || ' (sent ' || to_char(a.batch_exported_at, 'DD Mon YYYY') || ')',
    core_link_status = case when v_days >= coalesce(cfg('batch_unmatched_alert_days', '2')::numeric, 2) then 'not_found' else core_link_status end
  where id = a.id;
  if v_days >= coalesce(cfg('batch_unmatched_alert_days', '2')::numeric, 2) and a.core_link_status is distinct from 'not_found' then
    insert into audit_log (application_id, actor_name, action, detail)
    values (a.id, 'SIGTAS batch', 'sigtas_not_found', jsonb_build_object('days', round(v_days, 1)));
  end if;
  return 'waiting';
end $$;

create or replace function public.requeue_open_duplicate_checks() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into core_tax_jobs (application_id, kind)
  select a.id, 'duplicate_check' from applications a
   where a.status in ('submitted','under_review','info_requested','verified')
     and not exists (select 1 from core_tax_jobs j where j.application_id = a.id
                      and j.kind = 'duplicate_check' and j.status in ('queued','processing'));
  get diagnostics n = row_count;
  return n;
end $$;

-- Supervisor: take an application out of the SIGTAS batch process (e.g. rejected by SIGTAS)
create or replace function public.return_from_batch(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if officer_role() not in ('supervisor','admin') then raise exception 'Only a supervisor can do this'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required'; end if;
  update applications set status = 'verified', batch_id = null, batch_exported_at = null, core_link_status = null,
         core_last_error = 'Returned from SIGTAS batch: ' || p_reason, updated_at = now()
   where id = p_id and status = 'issuing';
  if not found then raise exception 'Application is not waiting for SIGTAS registration'; end if;
  insert into audit_log (application_id, actor, actor_name, action, detail)
  values (p_id, auth.uid(), _officer_name(), 'returned_from_batch', jsonb_build_object('reason', p_reason));
end $$;

-- ---------------------------------------------------------------------
-- Issue a TIN. Behaviour depends on integration_config.tin_source:
--   local  : number from the portal sequence (testing)
--   batch  : status -> 'issuing'; goes in the next SIGTAS batch file; the TIN
--            is recorded when the next day's extract is matched
--   core   : status -> 'issuing'; the bridge registers the taxpayer in the core
--            system, receives the TIN and completes the issue
--   manual : the supervisor registers in the core system and enters the TIN;
--            the bridge then confirms it exists in core
-- Duplicates (portal or core) block issuing unless an override reason is given.
-- ---------------------------------------------------------------------
drop function if exists public.issue_tin(uuid, text, text, text, text);
create or replace function public.issue_tin(
  p_id uuid, p_name text, p_address text, p_nature text, p_authority text,
  p_tin text default null, p_override_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a applications%rowtype; v_tin text; v_cert text; v_mode text; v_need boolean; v_override text;
begin
  if officer_role() not in ('supervisor','admin') then
    raise exception 'Only a supervisor can issue a TIN';
  end if;
  select * into a from applications where id = p_id for update;
  if a.id is null then raise exception 'Application not found'; end if;
  if a.status <> 'verified' then raise exception 'Application must be verified before a TIN is issued'; end if;
  if a.verified_by = auth.uid() and officer_role() <> 'admin' then
    raise exception 'The officer who verified the application cannot also issue the TIN';
  end if;
  if coalesce(trim(p_name),'') = '' or coalesce(trim(p_address),'') = '' then
    raise exception 'Certificate name and address are required';
  end if;

  v_mode     := cfg('tin_source', 'local');
  v_need     := v_mode in ('core','manual','batch') or cfg('require_core_check', 'false') = 'true';
  v_override := nullif(trim(coalesce(p_override_reason, '')), '');

  if v_override is null and exists (select 1 from portal_duplicates(p_id) d where d.status in ('issued','issuing')) then
    raise exception 'Another application for the same person / entity already has a TIN in this portal. Review the duplicates, or give an override reason.';
  end if;
  if v_need and v_override is null then
    if a.core_dup_status = 'possible_duplicate' then
      raise exception 'Possible duplicate found in the core tax system. Review the matches, or give an override reason.';
    elsif a.core_dup_status <> 'clear' then
      raise exception 'The core tax system duplicate check has not completed (status: %). Run the check again, or give an override reason.', a.core_dup_status;
    end if;
  end if;

  update applications set
    cert_name = upper(trim(p_name)), cert_address = trim(p_address),
    cert_nature = upper(trim(coalesce(p_nature,''))),
    cert_authority = upper(trim(coalesce(nullif(p_authority,''), 'IRC HEAD OFFICE'))),
    issued_by = auth.uid(), issue_override_reason = v_override, updated_at = now()
  where id = p_id;

  if v_mode = 'batch' then
    update applications set status = 'issuing', core_last_error = null, core_link_status = 'awaiting_batch',
           batch_id = null, batch_exported_at = null where id = p_id;
    insert into audit_log (application_id, actor, actor_name, action, detail)
    values (p_id, auth.uid(), _officer_name(), 'approved_for_sigtas',
            jsonb_strip_nulls(jsonb_build_object('override_reason', v_override)));
    return jsonb_build_object('status', 'issuing');
  end if;

  if v_mode = 'core' then
    update applications set status = 'issuing', core_last_error = null where id = p_id;
    insert into core_tax_jobs (application_id, kind, requested_by) values (p_id, 'register', auth.uid());
    insert into audit_log (application_id, actor, actor_name, action, detail)
    values (p_id, auth.uid(), _officer_name(), 'tin_requested_from_core',
            jsonb_strip_nulls(jsonb_build_object('override_reason', v_override)));
    return jsonb_build_object('status', 'issuing');
  end if;

  if v_mode = 'manual' then
    v_tin := regexp_replace(coalesce(p_tin, ''), '\s', '', 'g');
    if v_tin !~ '^[0-9]{9}$' then raise exception 'Enter the 9-digit TIN created in the core tax system'; end if;
    if exists (select 1 from applications where tin = v_tin and id <> p_id) then
      raise exception 'TIN % is already linked to another application in this portal', v_tin;
    end if;
  else
    v_tin := coalesce(a.tin, next_tin(a.app_type));
  end if;
  v_cert := nextval('certificate_seq')::text;

  update applications set
    status = 'issued', tin = v_tin, certificate_no = v_cert, issued_at = now(), updated_at = now(),
    core_link_status = case when v_mode = 'manual' then 'pending_confirmation' else core_link_status end,
    applicant_message = coalesce(applicant_message || E'\n', '') ||
      'Your TIN has been issued. Collect your certificate from ' ||
      coalesce(nullif(p_authority,''), 'IRC HEAD OFFICE') || ' or check your e-mail.'
  where id = p_id;
  if v_mode = 'manual' then
    insert into core_tax_jobs (application_id, kind, requested_by) values (p_id, 'confirm_tin', auth.uid());
  end if;

  insert into audit_log (application_id, actor, actor_name, action, detail)
  values (p_id, auth.uid(), _officer_name(), 'tin_issued',
          jsonb_strip_nulls(jsonb_build_object('tin', v_tin, 'certificate_no', v_cert, 'source', v_mode,
                                               'override_reason', v_override)));
  return jsonb_build_object('status', 'issued', 'tin', v_tin, 'certificate_no', v_cert);
end $$;

create or replace function public.log_certificate_print(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_officer() then raise exception 'Not authorised'; end if;
  insert into audit_log (application_id, actor, actor_name, action)
  values (p_id, auth.uid(), _officer_name(), 'certificate_printed');
end $$;

-- ---------------------------------------------------------------------
-- Row level security: no direct table access for the public
-- ---------------------------------------------------------------------
alter table public.officers              enable row level security;
alter table public.applications          enable row level security;
alter table public.application_documents enable row level security;
alter table public.audit_log             enable row level security;
alter table public.core_tax_jobs         enable row level security;
alter table public.integration_config    enable row level security;
alter table public.registration_batches  enable row level security;

drop policy if exists officers_read on public.officers;
create policy officers_read on public.officers for select to authenticated
  using (user_id = auth.uid() or public.is_officer());

drop policy if exists apps_officer_read on public.applications;
create policy apps_officer_read on public.applications for select to authenticated
  using (public.is_officer());

drop policy if exists docs_officer_read on public.application_documents;
create policy docs_officer_read on public.application_documents for select to authenticated
  using (public.is_officer());

drop policy if exists audit_officer_read on public.audit_log;
create policy audit_officer_read on public.audit_log for select to authenticated
  using (public.is_officer());

drop policy if exists core_jobs_officer_read on public.core_tax_jobs;
create policy core_jobs_officer_read on public.core_tax_jobs for select to authenticated
  using (public.is_officer());

revoke all on public.applications, public.application_documents, public.audit_log, public.officers from anon;
revoke all on public.core_tax_jobs, public.integration_config, public.registration_batches from anon;
drop policy if exists batches_officer_read on public.registration_batches;
create policy batches_officer_read on public.registration_batches for select to authenticated
  using (public.is_officer());
revoke insert, update, delete on public.core_tax_jobs, public.integration_config from authenticated;
revoke insert, update, delete on public.applications, public.application_documents, public.audit_log, public.officers from authenticated;

revoke all on function public.set_application_status(uuid,text,text,text,jsonb) from anon, public;
revoke all on function public.issue_tin(uuid,text,text,text,text,text,text) from anon, public;
revoke all on function public.portal_duplicates(uuid)                       from anon, public;
revoke all on function public.request_core_check(uuid)                      from anon, public;
revoke all on function public.integration_status()                          from anon, public;
revoke all on function public.bridge_heartbeat(jsonb)                       from anon, authenticated, public;
revoke all on function public.claim_core_jobs(integer)                      from anon, authenticated, public;
revoke all on function public.complete_core_job(uuid,boolean,jsonb,text,boolean) from anon, authenticated, public;
revoke all on function public.cfg(text,text)                                from anon, authenticated, public;
revoke all on function public.claim_batch_export()                          from anon, authenticated, public;
revoke all on function public.confirm_batch_export(uuid,text)               from anon, authenticated, public;
revoke all on function public.pending_reconciliation()                      from anon, authenticated, public;
revoke all on function public.record_sigtas_result(uuid,boolean,text,text,text,text,date) from anon, authenticated, public;
revoke all on function public.requeue_open_duplicate_checks()               from anon, authenticated, public;
revoke all on function public.return_from_batch(uuid,text)                  from anon, public;
revoke all on function public.log_certificate_print(uuid)                  from anon, public;
revoke all on function public.next_tin(text)                               from anon, authenticated, public;
grant execute on function public.set_application_status(uuid,text,text,text,jsonb) to authenticated;
grant execute on function public.issue_tin(uuid,text,text,text,text,text,text) to authenticated;
grant execute on function public.portal_duplicates(uuid)                   to authenticated;
grant execute on function public.request_core_check(uuid)                  to authenticated;
grant execute on function public.integration_status()                      to authenticated;
grant execute on function public.bridge_heartbeat(jsonb)                   to service_role;
grant execute on function public.claim_core_jobs(integer)                  to service_role;
grant execute on function public.complete_core_job(uuid,boolean,jsonb,text,boolean) to service_role;
grant execute on function public.claim_batch_export()                      to service_role;
grant execute on function public.confirm_batch_export(uuid,text)           to service_role;
grant execute on function public.pending_reconciliation()                  to service_role;
grant execute on function public.record_sigtas_result(uuid,boolean,text,text,text,text,date) to service_role;
grant execute on function public.requeue_open_duplicate_checks()           to service_role;
grant execute on function public.return_from_batch(uuid,text)              to authenticated;
grant execute on function public.log_certificate_print(uuid)                  to authenticated;
grant execute on function public.submit_application(text,jsonb)               to anon, authenticated;
grant execute on function public.attach_document(uuid,text,text,text,text,text,integer) to anon, authenticated;
grant execute on function public.get_application_status(text,text)           to anon, authenticated;
grant execute on function public.verify_certificate(text)                     to anon, authenticated;

-- ---------------------------------------------------------------------
-- Storage bucket for proof-of-identity documents (private)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('poi-documents', 'poi-documents', false, 5242880,
        array['application/pdf','image/jpeg','image/png'])
on conflict (id) do update set public = false, file_size_limit = 5242880,
        allowed_mime_types = array['application/pdf','image/jpeg','image/png'];

drop policy if exists poi_public_upload on storage.objects;
create policy poi_public_upload on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'poi-documents'
              and public.can_upload_to((storage.foldername(name))[1]));

drop policy if exists poi_officer_read on storage.objects;
create policy poi_officer_read on storage.objects for select to authenticated
  using (bucket_id = 'poi-documents' and public.is_officer());

-- ---------------------------------------------------------------------
-- After creating an officer's login in Authentication -> Users, add them:
--   insert into public.officers (user_id, full_name, role)
--   select id, 'Jane Officer', 'officer'    from auth.users where email = 'jane@irc.gov.pg';
--   insert into public.officers (user_id, full_name, role)
--   select id, 'John Supervisor', 'supervisor' from auth.users where email = 'john@irc.gov.pg';
-- ---------------------------------------------------------------------
