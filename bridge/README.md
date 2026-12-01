# IRC core tax bridge – setup guide for IRC ICT

The bridge links the online TIN portal to **SIGTAS** without exposing SIGTAS to the internet. It runs on the **isolated server**, which holds a daily copy of SIGTAS registrations.

```
   SIGTAS (core tax)                    Isolated server (bridge)                     TIN portal (cloud)
  ───────────────────                  ─────────────────────────                    ───────────────────
  daily extract (CSV) ──► inbox/ ──►   copy of SIGTAS registrations
                                        ├─ duplicate check of every new application ──►  officers see matches
                                        │                                           ◄──  supervisor approves
  overnight batch upload ◄── outbox/ ◄─ nightly batch file of approved applications
  (SIGTAS checks, assigns TIN,
   prints certificate)
  next day's extract ───► inbox/ ──►   match yesterday's batch ─── TIN ──────────────►  status "TIN issued" + SMS
                                        re-check all open applications
```

The bridge only makes **outbound HTTPS** calls to the portal database (`https://<project>.supabase.co`). It needs no inbound firewall rule and has no access to SIGTAS itself: it only reads the files you put in `inbox/` and writes files to `outbox/`.

## 1. What ICT needs to provide

| Item | Why |
|---|---|
| **The SIGTAS extract layout:** the column headings of the daily registration extract (CSV). | So the bridge can map them in `config.mjs` (`core.extract.columns`). TIN is mandatory. Add as many identity columns as possible: name, date of birth, NID, passport, driver's licence, IPA extract no., certificate of incorporation no., trading name, registration date. |
| **The SIGTAS batch-upload layout:** the file format the overnight job accepts. | So the bridge writes the batch file in that layout (`batch.columns`). |
| **Keep the portal reference in SIGTAS.** Store `PORTAL_REF` from the batch file and include it in the daily extract. | This gives exact next-day matching. Without it, matching falls back to an ID number (NID / passport / licence / IPA numbers) on a record whose **registration date** is on or after the batch date. Then REGISTRATION_DATE must be in the extract. |
| **A daily routine:** copy the extract into `inbox/` each morning, and upload the newest `outbox/` file to SIGTAS each night. | This can be manual at first and automated later with a scheduled script. |

## 2. Install
1. **Server:** Windows Server or Linux, with **Node.js 22.13 or later** (or 24 LTS) from <https://nodejs.org>. No other software or database is needed: the SIGTAS copy is kept in a built-in SQLite file (`data/sigtas-mirror.db`).
2. Copy this `bridge` folder to the server, for example `D:\irc-bridge` or `/opt/irc-bridge`.
3. Copy `.env.example` to `.env` and fill in `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (Supabase → Project Settings → API). **The service role key is a secret.** Make `.env` readable only by the account that runs the bridge.
4. Copy `config.example.mjs` to `config.mjs`. Set the extract column names, the batch file layout and `batch.exportAt` (the time the nightly batch file is written).
5. Test the connection:
   ```
   node --env-file=.env src/bridge.mjs --check
   ```
6. Load the first extract and check the result:
   ```
   node --env-file=.env src/bridge.mjs --load-extract D:\extracts\SIGTAS_EXTRACT_20261201.csv
   ```
7. Run it permanently as a service:
   - **Windows:** use NSSM (`nssm install IRC-TIN-Bridge "C:\Program Files\nodejs\node.exe" "--env-file=.env src\bridge.mjs"`, with the start directory set to the bridge folder), or Task Scheduler with "At startup" and "Restart on failure".
   - **Linux:** use `irc-tin-bridge.service` in this folder (`sudo cp irc-tin-bridge.service /etc/systemd/system/ && sudo systemctl enable --now irc-tin-bridge`).
8. Switch the portal to the SIGTAS batch process (Supabase SQL Editor):
   ```sql
   update public.integration_config set value = 'batch' where key = 'tin_source';
   ```
   Officers will now see **"SIGTAS link: connected"** on the dashboard. A supervisor's approval sends an application to the batch file, instead of the portal issuing a test TIN.

## 3. Daily operation
| When | What happens | Who |
|---|---|---|
| All day | Each new application is checked against the SIGTAS copy within about 15 seconds. Officers see the matches under **Duplicate checks**. | Automatic |
| `exportAt` (default 17:30) | `outbox/IRC_TIN_PORTAL_B<date>-<no>.csv` is written with every application approved since the last batch. Approvals after this time go into the next night's batch. | Automatic |
| Night | Upload the batch file to SIGTAS. SIGTAS runs its checks, creates the TINs and prints the certificates. | ICT / SIGTAS job |
| Morning | Put the new extract in `inbox/`. Within about a minute it is loaded, yesterday's batch is matched (the TIN is recorded, the taxpayer is texted and the officer sees "TIN issued"), and all open applications are checked again against the new copy. The file moves to `inbox/processed/`. | ICT copies the file, then automatic |
| Exceptions | An application not found in the extract for 2 days (setting `batch_unmatched_alert_days`) is flagged red for officers. A supervisor can **take it out of the SIGTAS process** after checking the SIGTAS upload log. | Officers |

You can also run each step by hand: `--export`, `--load-extract FILE`, `--reconcile`, or `--once` (one pass of duplicate checks).

## 4. Safety checks built in
- An extract with **fewer than half the rows** of the previous one is refused, and the old copy is kept, because it is probably truncated. To load it anyway, use `--force` with `--load-extract`. Refused files move to `inbox/failed/`.
- Files still being copied (modified less than 1 minute ago) are skipped until the copy finishes.
- A batch file is written to a temporary name and renamed only when it is complete. An application is marked "sent to SIGTAS" only after its file has been written. If the bridge stops half-way, the applications go into the next batch.
- The same application can never be in two batches.
- The portal won't approve an application that matches an existing SIGTAS taxpayer or another portal application, unless the supervisor records an override reason in the audit trail.
- If a TIN from the extract is already linked to a different application, the bridge doesn't record it. It flags a conflict for officers instead.

## 5. Data protection
The SIGTAS copy on this server holds taxpayer identity data. Keep the server isolated, encrypt its disk, restrict the `data/`, `inbox/` and `outbox/` folders to ICT staff, and give the extract only the columns listed above (no financial data). Delete processed extracts and batch files according to IRC's retention rules.

## 6. Other set-ups
- **The copy is kept in an IRC database instead (Oracle / SQL Server / PostgreSQL):** set `core.type: 'sql'` and give the duplicate queries and a `lookupByRef` query (see the end of `config.example.mjs`). Install the matching driver (`npm install oracledb`, `mssql` or `pg`), and run `--reconcile` after your own load job.
- **Testing without SIGTAS data:** set `core: { type: 'mock' }`.
