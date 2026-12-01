# Deployment guide

## Part A – Test environment (GitHub Pages + Supabase)

### 1. Create the database (about 10 minutes)
1. Sign up at <https://supabase.com>, then click **New project**. Choose the region closest to PNG (**Sydney – ap-southeast-2**) and set a strong database password.
2. Open **SQL Editor → New query**, paste the whole of `supabase/schema.sql` and click **Run**. The file can be run again safely.
3. Open **Authentication → Providers → Email** and **turn off "Allow new users to sign up"**. Only officers you create can sign in.
4. Open **Authentication → Users → Add user**. Create each officer with an e-mail address and password, then register them as officers in the SQL Editor:
   ```sql
   insert into public.officers (user_id, full_name, role, office)
   select id, 'Jane Officer', 'officer', 'IRC HEAD OFFICE' from auth.users where email = 'jane@irc.gov.pg';

   insert into public.officers (user_id, full_name, role, office)
   select id, 'John Supervisor', 'supervisor', 'IRC HEAD OFFICE' from auth.users where email = 'john@irc.gov.pg';
   ```
   Roles: `officer` reviews and verifies, `supervisor` can also issue TINs, and `admin` can do everything. To remove someone's access: `update officers set active = false where ...`.
5. Open **Project Settings → API** and copy the **Project URL** and the **anon public** key. The anon key is meant to be public: the database rules above are what protect the data. **Never** put the `service_role` key in the website.

### 2. Publish on GitHub Pages
1. In the GitHub repository, open **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
2. Open **Settings → Secrets and variables → Actions → Variables** and add:
   | Variable | Value |
   |---|---|
   | `SUPABASE_URL` | `https://xxxx.supabase.co` |
   | `SUPABASE_ANON_KEY` | the anon public key |
   | `PORTAL_ENV` | `test` |
   | `PUBLIC_BASE_URL` | *(optional)* e.g. `https://<user>.github.io/<repo>` |
3. Push to `main`, or run the workflow from the **Actions** tab. The site will be at `https://<user>.github.io/<repo>/`.
   If the variables are not set, the site deploys in demo mode.

### 3. SMS notifications to taxpayers
Applicants tick **"Send me SMS updates"** on the form (ticked by default) and give a mobile number. Every time the application status changes, the database queues a text message and the `send-sms` function sends it.

| Status | Default message (each fits in a single 160-character SMS) |
|---|---|
| Submitted | IRC PNG: We received your TIN application {ref}. Track it at {status_url} |
| Under review | IRC PNG: Your TIN application {ref} is now being reviewed by an IRC officer. |
| More information needed | IRC PNG: More information is needed for TIN application {ref}. See {status_url} |
| Verified | IRC PNG: Your TIN application {ref} has been verified and is awaiting final approval. |
| Rejected | IRC PNG: TIN application {ref} was not approved. Reason: {status_url} |
| TIN issued | IRC PNG: Your TIN is {tin} (certificate {cert}). Collect your certificate from {authority} or check your e-mail. |

The reason for a rejection or an information request is **not** put in the SMS. It stays on the status page, which needs the reference number and e-mail address to open.

**a) Install the database part.** Run `supabase/sms_notifications.sql` in the SQL Editor (after `schema.sql`). Then set the portal address used in the messages:
```sql
update public.sms_config set value = 'https://josiarivita.github.io/tin-registration-portal' where key = 'portal_url';
```
To edit a message or switch one off:
```sql
update public.sms_settings set template = '...' where status = 'verified';
update public.sms_settings set enabled = false where status = 'under_review';
```

**b) Choose an SMS gateway.** For PNG numbers, ask **Digicel PNG** or **Vodafone PNG** about their bulk / enterprise SMS API. A local gateway usually gives the best delivery and price, and can register **"IRC PNG"** as the sender name. **Twilio** also works for testing. Check with the provider that the sender name you want is allowed for PNG.

**c) Deploy the sender function** (needs the [Supabase CLI](https://supabase.com/docs/guides/cli)):
```bash
supabase login
supabase link --project-ref <your-project-ref>
supabase functions deploy send-sms --no-verify-jwt
supabase secrets set SMS_WEBHOOK_SECRET=<long random string> SMS_SENDER="IRC PNG" SMS_PROVIDER=log
```
`SMS_PROVIDER=log` is a **dry run**: messages are marked as sent and written to the function logs, but no SMS goes out. Use it to test the whole flow. When the gateway account is ready, switch to one of these:
```bash
# Twilio
supabase secrets set SMS_PROVIDER=twilio TWILIO_ACCOUNT_SID=AC... TWILIO_AUTH_TOKEN=... TWILIO_FROM=+1...
# A local gateway with an HTTP API (adjust to the provider's documentation)
supabase secrets set SMS_PROVIDER=http \
  SMS_HTTP_URL=https://api.provider.example/sms/send \
  SMS_HTTP_HEADERS='{"Authorization":"Bearer <api key>"}' \
  SMS_HTTP_BODY='{"to":"{to_local}","from":"{from}","text":"{message}"}' \
  SMS_HTTP_SUCCESS_REGEX='"status":"(ok|success)"'
```
Placeholders for the HTTP gateway: `{to}` = +67571234567, `{to_local}` = 67571234567, `{from}` = sender name, `{message}` = text. For a form-encoded API, add `"Content-Type":"application/x-www-form-urlencoded"` to the headers and write the body as `to={to}&text={message}`.

**d) Connect the database to the function.** Open **Database → Webhooks → Create a new hook**:
- Table: `notifications`. Events: **Insert**.
- Type: **Supabase Edge Functions**, then choose `send-sms` with method POST.
- HTTP header: `x-webhook-secret` = the same secret as above.

**e) Retry failed messages (recommended).** Turn on the `pg_cron` and `pg_net` extensions (**Database → Extensions**), then run:
```sql
select cron.schedule('sms-retry', '*/5 * * * *', $$
  select net.http_post(
    url     := 'https://<your-project-ref>.supabase.co/functions/v1/send-sms',
    headers := jsonb_build_object('x-webhook-secret', '<same secret>', 'Content-Type', 'application/json'),
    body    := '{}'::jsonb);
$$);
```
Each message is tried up to 3 times. Officers see every message, its delivery status and any error on the application screen, and can **Resend** it, including to a corrected number.

**Numbers accepted:** an 8-digit PNG mobile (for example 7123 4567, +675 7123 4567 or 675 71234567), or an overseas number written with + and the country code. 7-digit PNG landlines can't receive SMS: the form rejects them, and the database records them as "skipped".

**Applications from the mobile app:** the trigger works on the `applications` table, so mobile-app applications get SMS too, as long as their data includes `sms_opt_in` and `sms_mobile` (or the `phone` column is filled).

### 4. Link to SIGTAS (duplicate checks and TIN registration)
IRC's chosen process: the portal never writes to SIGTAS directly.
1. Each day's **SIGTAS registration extract** is loaded onto an **isolated server**. Every new portal application is checked against it, and against the other portal applications, for duplicates.
2. When a supervisor **approves** an application, it goes into that evening's **batch file**. The file is uploaded to SIGTAS overnight. SIGTAS runs its own checks, creates the TIN and **prints the certificate**.
3. The **next day's extract** is matched against the previous day's batch. The TIN is recorded in the portal and the taxpayer is texted. Applications not found are flagged for officers.

The **core tax bridge** in the `bridge/` folder does all of this on the isolated server. Setup steps for ICT are in **[bridge/README.md](../bridge/README.md)**. To switch the portal over once the bridge is running:
```sql
update public.integration_config set value = 'batch' where key = 'tin_source';
```
| `tin_source` | Behaviour |
|---|---|
| `local` (default) | Testing only: the portal generates TINs itself. |
| `batch` | **IRC plan**: approve → nightly SIGTAS batch → TIN from the next-day extract. Approval is blocked if the SIGTAS duplicate check hasn't passed, unless an override reason is recorded. |
| `manual` | The supervisor registers the taxpayer in SIGTAS by hand and types the TIN in. The bridge then checks that TIN exists in the next extract. |
| `core` | Not used: direct registration in the core system. |

Officers see the link status at the top of the dashboard (connected or not, the extract date, tonight's batch count, and applications waiting for the extract). Each application has a **Duplicate checks** panel with **Check SIGTAS again**, and a filter for **Awaiting SIGTAS**. When the TIN comes from SIGTAS, the official certificate is the one SIGTAS prints. The portal's certificate page stays available as a copy.

### 5. Test checklist
- [ ] Submit one individual and one enterprise application, each with PDF and JPG uploads.
- [ ] Check the status page with the correct e-mail address and with a wrong one (the wrong one must show nothing).
- [ ] Officer: start a review, request information (check the message appears on the status page), resume, then verify.
- [ ] Try to issue the TIN as the same officer (must be refused), then issue it as a supervisor.
- [ ] Print the certificate on A4 landscape and scan the barcode.
- [ ] Verify the certificate number on `verify.html`.
- [ ] Sign in with a Supabase user who is *not* in `officers` (must be refused).
- [ ] SIGTAS link: load a test extract, submit an application for a taxpayer who is in the extract (it must show "Possible duplicate"), approve a new one, run `--export`, then load an extract that contains its PORTAL_REF. It must become "TIN issued" with the SIGTAS TIN.
- [ ] SMS: with `SMS_PROVIDER=log`, check that one message per status change appears as "sent" on the officer screen. Then switch to the real gateway and confirm a test phone receives the messages. Try a landline number (it must be rejected) and one opted-out application ("skipped").

## Part B – Moving to production on the IRC website

| Item | What to do |
|---|---|
| **Hosting the pages** | The portal is static files, so copy everything except `supabase/`, `docs/` and `.github/` to the IRC web server (for example `https://www.irc.gov.pg/tin/`), or point a sub-domain such as `tin.irc.gov.pg` at it. Set `ENVIRONMENT: 'production'` and `PUBLIC_BASE_URL` in `assets/js/config.js`. HTTPS is mandatory. |
| **Database location / data sovereignty** | Taxpayer data is sensitive. Confirm with IRC ICT and legal whether a cloud-hosted database is acceptable. If not, Supabase can be **self-hosted** on IRC or PNG government servers (Docker), and the same `schema.sql` and site work unchanged. |
| **TIN numbering** | Solved by the SIGTAS batch process (A.4): SIGTAS creates every TIN. Set `tin_source = 'batch'` before go-live. The portal's own numbering is for testing only. |
| **Duplicate checks** | Automated against the daily SIGTAS extract on the isolated server (A.4), and between portal applications. |
| **Official artwork** | Add the official PNG crest and IRC logo to `assets/img/`. The printed certificate still gets the physical seal and signature in the seal box. |
| **SMS notifications** | Already built (see A.3). For production, sign a bulk SMS agreement with Digicel or Vodafone PNG, register the sender name, budget for about 4–6 messages per application, and change `portal_url` to the IRC address. |
| **E-mail notifications** | Optional: an e-mail channel can reuse the same `notifications` outbox. |
| **Spam protection** | Turn on Supabase **Auth → Bot and abuse protection (hCaptcha/Turnstile)** and rate limits. You can also add a CAPTCHA to `apply.html`. |
| **Officer security** | Turn on multi-factor authentication for officer accounts, use @irc.gov.pg e-mail addresses only, and review `audit_log` regularly. |
| **Backups** | Use a paid Supabase plan for daily backups or point-in-time recovery, or back up the self-hosted Postgres. |
| **Privacy notice** | Add IRC's privacy statement to `index.html` explaining how applicant data is used and stored. |
| **Draft data** | Form drafts are saved in the applicant's own browser. On shared computers (for example kiosks at IRC offices), applicants should press **Clear form**, or the draft feature can be turned off in `assets/js/form.js`. |
