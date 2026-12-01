-- =====================================================================
--  PNG IRC – TIN Portal : SMS notifications to taxpayers
--  Run AFTER schema.sql (SQL Editor -> New query -> Run). Safe to re-run.
-- =====================================================================
--  How it works
--   1. When an application is created or its status changes, a trigger
--      writes a row to public.notifications (an "outbox").
--        - queued  : will be sent
--        - skipped : applicant did not opt in, or no valid mobile number
--   2. A Database Webhook on INSERT into notifications calls the Edge
--      Function "send-sms", which claims queued rows, sends them through
--      the configured SMS gateway and records the result (sent / failed).
--   3. Failed messages are retried up to 3 times (when pg_cron is set up,
--      see docs/DEPLOYMENT.md). Officers can resend from the dashboard.
--   An SMS problem NEVER blocks the status change itself.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Settings: one editable template per status
-- Placeholders: {ref} {name} {tin} {cert} {authority} {status_url}
-- Keep messages under 160 characters to fit in one SMS.
-- ---------------------------------------------------------------------
create table if not exists public.sms_settings (
  status   text primary key
           check (status in ('submitted','under_review','info_requested','verified','rejected','issuing','issued')),
  enabled  boolean not null default true,
  template text not null
);

alter table public.sms_settings drop constraint if exists sms_settings_status_check;
alter table public.sms_settings add constraint sms_settings_status_check
  check (status in ('submitted','under_review','info_requested','verified','rejected','issuing','issued'));

insert into public.sms_settings (status, enabled, template) values
 ('submitted',      true, 'IRC PNG: We received your TIN application {ref}. Track it at {status_url}'),
 ('under_review',   true, 'IRC PNG: Your TIN application {ref} is now being reviewed by an IRC officer.'),
 ('info_requested', true, 'IRC PNG: More information is needed for TIN application {ref}. See {status_url}'),
 ('verified',       true, 'IRC PNG: Your TIN application {ref} has been verified and is awaiting final approval.'),
 ('rejected',       true, 'IRC PNG: TIN application {ref} was not approved. Reason: {status_url}'),
 ('issuing',        false, 'IRC PNG: Your TIN application {ref} has been approved and is being registered. We will text your TIN shortly.'),
 ('issued',         true, 'IRC PNG: Your TIN is {tin} (certificate {cert}). Collect your certificate from {authority} or check your e-mail.')
on conflict (status) do nothing;

create table if not exists public.sms_config (
  key   text primary key,
  value text not null
);
insert into public.sms_config (key, value) values
 ('portal_url', 'https://josiarivita.github.io/tin-registration-portal')
on conflict (key) do nothing;
--  Change later with:  update public.sms_config set value = 'https://www.irc.gov.pg/tin' where key = 'portal_url';

-- ---------------------------------------------------------------------
-- Outbox
-- ---------------------------------------------------------------------
create table if not exists public.notifications (
  id                  uuid primary key default gen_random_uuid(),
  application_id      uuid references public.applications(id) on delete cascade,
  channel             text not null default 'sms' check (channel in ('sms')),
  event               text not null,
  recipient           text,
  body                text not null,
  status              text not null default 'queued'
                      check (status in ('queued','sending','sent','failed','skipped')),
  attempts            integer not null default 0,
  provider            text,
  provider_message_id text,
  error               text,
  created_by          uuid,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  sent_at             timestamptz
);
create index if not exists notifications_queue_idx on public.notifications(status, created_at);
create index if not exists notifications_app_idx   on public.notifications(application_id, created_at);

-- ---------------------------------------------------------------------
-- Phone number normalisation -> E.164 (+675XXXXXXXX)
--   PNG numbers: 8 digits are mobile (7 digits are landlines and cannot
--   receive SMS). Accepts "7123 4567", "675 7123 4567", "+675-7123-4567",
--   "00675…" and international numbers written with "+".
-- ---------------------------------------------------------------------
create or replace function public.normalize_png_mobile(p text) returns text
language plpgsql immutable as $$
declare d text;
begin
  if p is null then return null; end if;
  d := regexp_replace(p, '[^0-9+]', '', 'g');
  d := regexp_replace(d, '^00', '+');
  if d ~ '^[0-9]{8}$'       then return '+675' || d; end if;
  if d ~ '^675[0-9]{8}$'    then return '+' || d; end if;
  if d ~ '^\+675[0-9]{8}$'  then return d; end if;
  if d ~ '^\+675'           then return null; end if;          -- PNG landline or malformed
  if d ~ '^\+[1-9][0-9]{7,14}$' then return d; end if;         -- overseas mobile
  return null;
end $$;

create or replace function public.sms_render(p_template text, a public.applications) returns text
language sql stable security definer set search_path = public as $$
  select replace(replace(replace(replace(replace(replace(p_template,
    '{ref}',        a.reference_no),
    '{tin}',        coalesce(a.tin, '')),
    '{cert}',       coalesce(a.certificate_no, '')),
    '{authority}',  coalesce(a.cert_authority, 'IRC HEAD OFFICE')),
    '{name}',       left(coalesce(nullif(a.data->>'first_name',''), a.applicant_name), 30)),
    '{status_url}', coalesce((select value from sms_config where key = 'portal_url'), '') || '/status.html');
$$;

-- ---------------------------------------------------------------------
-- Trigger: queue an SMS whenever an application is created or its status changes
-- ---------------------------------------------------------------------
create or replace function public.queue_status_sms() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  s     sms_settings%rowtype;
  v_raw text;
  v_to  text;
  v_opt boolean;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;
  -- a failed core-system registration returns the application to 'verified': don't text again
  if tg_op = 'UPDATE' and old.status = 'issuing' then
    if new.status <> 'issued' then return new; end if;
  end if;
  select * into s from sms_settings where status = new.status;
  if not found or not s.enabled then return new; end if;

  v_opt := lower(coalesce(new.data->>'sms_opt_in', 'false')) in ('true','yes','1');
  v_raw := coalesce(nullif(new.data->>'sms_mobile', ''), new.phone);
  v_to  := normalize_png_mobile(v_raw);

  insert into notifications (application_id, event, recipient, body, status, error)
  values (new.id, new.status, v_to, sms_render(s.template, new),
          case when v_opt and v_to is not null then 'queued' else 'skipped' end,
          case when not v_opt       then 'Applicant did not opt in to SMS updates'
               when v_to is null    then 'No valid mobile number (' || coalesce(nullif(v_raw,''), 'none given') || ')'
          end);
  return new;
exception when others then
  raise warning 'queue_status_sms failed for %: %', new.id, sqlerrm;
  return new;   -- never block the status change because of SMS
end $$;

drop trigger if exists applications_sms on public.applications;
create trigger applications_sms
  after insert or update of status on public.applications
  for each row execute function public.queue_status_sms();

-- ---------------------------------------------------------------------
-- Used by the send-sms Edge Function (service role only)
-- ---------------------------------------------------------------------
create or replace function public.claim_sms_batch(p_limit integer default 20)
returns setof public.notifications
language plpgsql security definer set search_path = public as $$
begin
  -- give up on messages stuck "sending" after 3 attempts
  update notifications set status = 'failed', updated_at = now(),
         error = coalesce(error, 'Gave up after 3 attempts')
  where status = 'sending' and attempts >= 3 and updated_at < now() - interval '10 minutes';

  return query
  update notifications n
     set status = 'sending', attempts = n.attempts + 1, updated_at = now()
   where n.id in (
     select id from notifications
      where channel = 'sms' and attempts < 3 and (
            status = 'queued'
         or (status = 'failed'  and updated_at < now() - interval '2 minutes')
         or (status = 'sending' and updated_at < now() - interval '10 minutes'))
      order by created_at
      limit greatest(1, least(p_limit, 100))
      for update skip locked)
  returning n.*;
end $$;

create or replace function public.complete_sms(
  p_id uuid, p_ok boolean, p_provider text, p_message_id text default null, p_error text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  update notifications set
    status = case when p_ok then 'sent' else 'failed' end,
    provider = p_provider,
    provider_message_id = left(p_message_id, 200),
    error = case when p_ok then null else left(p_error, 500) end,
    sent_at = case when p_ok then now() else sent_at end,
    updated_at = now()
  where id = p_id and status = 'sending';
end $$;

-- ---------------------------------------------------------------------
-- Officers: resend a message (creates a new queued copy -> webhook fires)
-- ---------------------------------------------------------------------
create or replace function public.resend_sms(p_notification_id uuid, p_recipient text default null)
returns void language plpgsql security definer set search_path = public as $$
declare n notifications%rowtype; v_to text;
begin
  if not is_officer() then raise exception 'Not authorised'; end if;
  select * into n from notifications where id = p_notification_id;
  if n.id is null then raise exception 'Message not found'; end if;
  v_to := normalize_png_mobile(coalesce(nullif(p_recipient, ''), n.recipient));
  if v_to is null then raise exception 'Enter a valid mobile number'; end if;
  insert into notifications (application_id, event, recipient, body, status, created_by)
  values (n.application_id, n.event, v_to, n.body, 'queued', auth.uid());
  insert into audit_log (application_id, actor, actor_name, action, detail)
  values (n.application_id, auth.uid(), _officer_name(), 'sms_resent', jsonb_build_object('to', v_to));
end $$;

-- ---------------------------------------------------------------------
-- Security
-- ---------------------------------------------------------------------
alter table public.notifications enable row level security;
alter table public.sms_settings  enable row level security;
alter table public.sms_config    enable row level security;

drop policy if exists notifications_officer_read on public.notifications;
create policy notifications_officer_read on public.notifications for select to authenticated
  using (public.is_officer());
drop policy if exists sms_settings_officer_read on public.sms_settings;
create policy sms_settings_officer_read on public.sms_settings for select to authenticated
  using (public.is_officer());

revoke all on public.notifications, public.sms_settings, public.sms_config from anon;
revoke insert, update, delete on public.notifications, public.sms_settings, public.sms_config from authenticated;

revoke all on function public.claim_sms_batch(integer)                     from anon, authenticated, public;
revoke all on function public.complete_sms(uuid,boolean,text,text,text)    from anon, authenticated, public;
revoke all on function public.resend_sms(uuid,text)                         from anon, public;
revoke all on function public.queue_status_sms()                            from anon, authenticated, public;
revoke all on function public.sms_render(text, public.applications)         from anon, authenticated, public;
grant execute on function public.claim_sms_batch(integer)                  to service_role;
grant execute on function public.complete_sms(uuid,boolean,text,text,text) to service_role;
grant execute on function public.resend_sms(uuid,text)                      to authenticated;
