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

create or replace function public.issue_tin(
  p_id uuid, p_name text, p_address text, p_nature text, p_authority text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a applications%rowtype; v_tin text; v_cert text;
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

  v_tin  := coalesce(a.tin, next_tin(a.app_type));
  v_cert := nextval('certificate_seq')::text;

  update applications set
    status = 'issued', tin = v_tin, certificate_no = v_cert,
    cert_name = upper(trim(p_name)), cert_address = trim(p_address),
    cert_nature = upper(trim(coalesce(p_nature,''))),
    cert_authority = upper(trim(coalesce(nullif(p_authority,''), 'IRC HEAD OFFICE'))),
    issued_by = auth.uid(), issued_at = now(), updated_at = now(),
    applicant_message = coalesce(applicant_message || E'\n', '') ||
      'Your TIN has been issued. Collect your certificate from ' ||
      coalesce(nullif(p_authority,''), 'IRC HEAD OFFICE') || ' or check your e-mail.'
  where id = p_id;

  insert into audit_log (application_id, actor, actor_name, action, detail)
  values (p_id, auth.uid(), _officer_name(), 'tin_issued',
          jsonb_build_object('tin', v_tin, 'certificate_no', v_cert));

  return jsonb_build_object('tin', v_tin, 'certificate_no', v_cert);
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

revoke all on public.applications, public.application_documents, public.audit_log, public.officers from anon;
revoke insert, update, delete on public.applications, public.application_documents, public.audit_log, public.officers from authenticated;

revoke all on function public.set_application_status(uuid,text,text,text,jsonb) from anon, public;
revoke all on function public.issue_tin(uuid,text,text,text,text)           from anon, public;
revoke all on function public.log_certificate_print(uuid)                  from anon, public;
revoke all on function public.next_tin(text)                               from anon, authenticated, public;
grant execute on function public.set_application_status(uuid,text,text,text,jsonb) to authenticated;
grant execute on function public.issue_tin(uuid,text,text,text,text)           to authenticated;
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
