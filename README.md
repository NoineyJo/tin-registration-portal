# PNG IRC – Online TIN Registration Portal

An online version of IRC forms **TIN1** (Non-Individual) and **TIN2** (Individual). Applications are stored in a remote database, reviewed and verified by IRC officers, and only then is a TIN issued and a **Taxpayer Registration Certificate** generated.

> **Status: test build.** The portal is hosted on GitHub Pages for testing. Every certificate printed from the test build carries a "SPECIMEN – TEST SYSTEM" watermark.

## How it works

```
Applicant (public website)            Remote database (Supabase / Postgres)          IRC officers (/officer)
──────────────────────────           ─────────────────────────────────────          ────────────────────────
TIN1 / TIN2 wizard ── submit ──────▶  applications  (status: submitted)
upload ID / POI documents ─────────▶  private storage bucket "poi-documents"
                                                                                ◀── Officer: start review, checklist,
                                                                                     request info / reject / verify
                                      status: verified  ─────────────────────▶  Supervisor: issue TIN
                                      TIN + certificate no. generated           ◀── print certificate (A4, barcode)
status page (ref + e-mail)  ◀──────── status, TIN, messages to the applicant
verify page (certificate no.) ◀────── confirms the certificate is genuine
```

| Page | Who | Purpose |
|---|---|---|
| `index.html` | Public | Landing page and requirements |
| `apply.html?type=individual` | Public | TIN2 – individual application (9 steps) |
| `apply.html?type=non_individual` | Public | TIN1 – enterprise application (10 steps) |
| `status.html` | Public | Track an application with its reference number and e-mail address |
| `verify.html` | Public | Verify a certificate number |
| `officer/index.html` | IRC staff | Sign-in, work queue, review, verify, issue |
| `officer/certificate.html` | IRC staff | Printable Taxpayer Registration Certificate |
| `bridge/` | IRC ICT | Core tax bridge for the isolated server (SIGTAS copy, duplicate checks, batch files) |

### Controls built into the database (`supabase/schema.sql`)
- The public key **cannot read any table**. Applicants can only call narrow functions: submit, attach documents (within 2 hours of submitting), check status (needs reference **and** e-mail) and verify a certificate.
- Officers must sign in **and** be listed in the `officers` table. Every status change goes through a function that enforces the workflow:
  `submitted → under_review → (info_requested ↔ under_review) → verified → issued`, with `rejected` possible at any review stage.
- **Maker-checker:** only a `supervisor` or `admin` can issue a TIN, and not on an application they verified themselves (an `admin` can override this).
- Issued records are locked. Every action (submit, review, verify, issue, print) is written to `audit_log`.
- ID documents sit in a **private** bucket; officers open them through 5-minute signed links.

### Link to SIGTAS (`bridge/`)
A small service on IRC's **isolated server** holds a daily copy of SIGTAS registrations. It **checks every application for duplicates** (by NID, passport, licence, IPA numbers, or name plus date of birth), writes approved registrations to a **nightly batch file** for upload to SIGTAS, and **matches the next day's extract** so the TIN SIGTAS created is recorded in the portal and texted to the taxpayer. SIGTAS is never exposed to the internet. Setup: [bridge/README.md](bridge/README.md).

### SMS updates to the taxpayer (`supabase/sms_notifications.sql`, `supabase/functions/send-sms`)
If the applicant opts in, they get a text message every time their application status changes: submitted, under review, more information needed, verified, rejected, and TIN issued (with the TIN number). A database trigger queues each message and an Edge Function sends it through Digicel/Vodafone PNG (any HTTP SMS API), Twilio, or a dry-run log. Failed messages are retried, and officers can see each message and resend it. An SMS problem never blocks the review workflow. Setup: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#3-sms-notifications-to-taxpayers).

## Try it now (demo mode)
With no database configured, the site runs in **demo mode** and keeps its data in the browser only.
1. Open the site and submit a test application.
2. Go to `officer/index.html` and sign in as `officer@irc.gov.pg` with the password `demo1234`. Start the review, tick the checklist and click **Mark as verified**.
3. Sign out, then sign in as `supervisor@irc.gov.pg` (password `demo1234`), open the application and click **Issue TIN & certificate**.
4. Click **View / print certificate**. **Load sample data** adds two example applications.
5. The **SMS to taxpayer** panel on each application shows the messages that would be sent. In demo mode nothing is actually sent.

## Set up the real database
See **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)** for the steps. In short: create a Supabase project, run `supabase/schema.sql`, create the officer logins, then set the `SUPABASE_URL` and `SUPABASE_ANON_KEY` repository variables. Each push redeploys the site.

## Customise
- **Form fields / wording:** `assets/js/forms-schema.js` (the forms, the review screen and the officer view all read from this file).
- **Logos on the certificate:** add `assets/img/png-crest.png` and `assets/img/irc-logo.png` (official IRC artwork).
- **Certificate layout:** `officer/certificate.html`.
- **TIN source:** `integration_config.tin_source`. Use `local` for testing; `batch` (SIGTAS creates the TIN) for production.

No build step is needed: the site is plain HTML, CSS and JavaScript. The only library is `supabase-js`, loaded from a CDN when a database is configured.
