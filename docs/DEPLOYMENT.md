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

### 3. Test checklist
- [ ] Submit one individual and one enterprise application, each with PDF and JPG uploads.
- [ ] Check the status page with the correct e-mail address and with a wrong one (the wrong one must show nothing).
- [ ] Officer: start a review, request information (check the message appears on the status page), resume, then verify.
- [ ] Try to issue the TIN as the same officer (must be refused), then issue it as a supervisor.
- [ ] Print the certificate on A4 landscape and scan the barcode.
- [ ] Verify the certificate number on `verify.html`.
- [ ] Sign in with a Supabase user who is *not* in `officers` (must be refused).

## Part B – Moving to production on the IRC website

| Item | What to do |
|---|---|
| **Hosting the pages** | The portal is static files, so copy everything except `supabase/`, `docs/` and `.github/` to the IRC web server (for example `https://www.irc.gov.pg/tin/`), or point a sub-domain such as `tin.irc.gov.pg` at it. Set `ENVIRONMENT: 'production'` and `PUBLIC_BASE_URL` in `assets/js/config.js`. HTTPS is mandatory. |
| **Database location / data sovereignty** | Taxpayer data is sensitive. Confirm with IRC ICT and legal whether a cloud-hosted database is acceptable. If not, Supabase can be **self-hosted** on IRC or PNG government servers (Docker), and the same `schema.sql` and site work unchanged. |
| **TIN numbering** | **Critical.** The test sequences (individual TINs from `100000001`, enterprise TINs from `500000001`, certificates from `130000001`) are placeholders. Before go-live, either change `next_tin()` to use IRC's real TIN format and check digit, starting above the highest TIN already issued, or (preferred) have it request the TIN from IRC's core tax administration system so there is one source of truth. |
| **Duplicate checks** | Officers should search the core tax system for an existing TIN before verifying. This step is on the checklist. It can be automated later through an API. |
| **Official artwork** | Add the official PNG crest and IRC logo to `assets/img/`. The printed certificate still gets the physical seal and signature in the seal box. |
| **E-mail notifications** | Optional: add a Supabase Edge Function or database webhook to e-mail applicants when the status changes. |
| **Spam protection** | Turn on Supabase **Auth → Bot and abuse protection (hCaptcha/Turnstile)** and rate limits. You can also add a CAPTCHA to `apply.html`. |
| **Officer security** | Turn on multi-factor authentication for officer accounts, use @irc.gov.pg e-mail addresses only, and review `audit_log` regularly. |
| **Backups** | Use a paid Supabase plan for daily backups or point-in-time recovery, or back up the self-hosted Postgres. |
| **Privacy notice** | Add IRC's privacy statement to `index.html` explaining how applicant data is used and stored. |
| **Draft data** | Form drafts are saved in the applicant's own browser. On shared computers (for example kiosks at IRC offices), applicants should press **Clear form**, or the draft feature can be turned off in `assets/js/form.js`. |
