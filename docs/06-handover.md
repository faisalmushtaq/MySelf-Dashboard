# 6. Handover

Everything needed to run, deploy, operate and roll back the MySelf Research
Dashboard. Read [02-architecture.md](02-architecture.md) and
[03-completeness.md](03-completeness.md) first for the why, and
[12-studies-and-surveys.md](12-studies-and-surveys.md) for several studies and
surveys (survey decision D-56). For working on the
code itself — where things are, how data flows through them, and step-by-step
recipes (a new page, callable, codebook name, survey release, scoring scheme,
re-vendoring the survey) — see the
[maintainers' guide](10-maintainers-guide.md).

**Status at handover (2026-09-28).** Built and tested end to end against the
Firebase Emulator Suite with synthetic data. **Not yet deployed**: this work had
no credentials for `myself-research`, and deploying into the survey's project is a
decision for its owners. §5 is the deployment procedure.

---

## 1. Architecture in one picture

```
 Browser (React SPA, Hosting site "myself-research-dashboard")
   │  Google sign-in (Firebase Auth) — ID token on every call
   │  every call and read names the study on screen (header switcher)
   │
   ├── callables (europe-west2, codebase "dashboard") ─────────────┐
   │     whoAmI · querySessions · getSessionDetail · getAnalytics  │ role + allowlist
   │     getQuestionAnalytics · getQuestionHistory · updateReview  │ + the study (registered,
   │     addNote · previewExport · createExport · getSettings ·    │ and the caller may see it)
   │     updateAccessPolicy · updatePolicy · setDashboardRole ·    │ checked on EVERY call;
   │     rebuildSummaries · registerReleaseManifest · getSurveys · │ audited
   │     getStudyAccess · updateStudyAccess · logChartDownload …   │
   ├── GET downloadExport?study=…&job=… (Bearer ID token) ─────────┘
   └── direct Firestore reads, "dashboard" DB (rules-enforced, per study):
         releases · meta/freshness · reviews(+notes) · own savedViews (r/w)
         · own exportJobs · own auditLog (admins: all)

 Firestore (default)  ← survey devices via saveSitting (survey repo)
   studies/{study} (the registry)          read: which studies exist
   studies/{study}/sessions/{id}  ──trigger onSessionWritten──►  Firestore "dashboard"
     (any registered study)                                       studies/{study}/sessionSummaries/{id}
 Storage: dashboard-exports/{jobId}/… (no client access; 24 h; hourly cleanup)
```

## 2. Repository structure

```
packages/core/        domain logic, no Firebase: manifest index, replay, completeness@1,
                      statuses, filters/query, analytics, questions & versions, CSV,
                      export shaping, API contract, roles. src/node: hashing and the
                      synthetic data generator. src/survey: BIDS and linkage on the
                      survey's data layer. src/vendor/: the survey's evaluate() and
                      data layer, copied verbatim. test-fixtures/ybm: real manifests.
apps/functions/       Firebase Functions (codebase "dashboard"): src/api/* callables,
                      summaries.ts (trigger + rebuild), store.ts (in-memory mirror),
                      authz.ts, audit.ts, exporters/ (XLSX, PDF), build-deploy.mjs.
                      test/: integration tests against the emulators.
apps/web/             React + Vite SPA: app/ (auth, shell, filters), pages/,
                      components/, charts/, lib/ (Firebase client, API, hooks).
firestore/            dashboard.rules, dashboard.indexes.json, rules tests.
releases/             the survey's release manifests, registered by the setup workflow.
e2e/                  Playwright end-to-end tests.
scripts/              emulator-setup, sync-releases, bootstrap-admin, firebase-ops,
                      vendor-survey, check-vendored, check-privacy.
docs/                 01 audit · 02 architecture · 03 completeness · 04 risks · 05 plan · 06 this
                      · 07 figures · 08 scoring · 09 data quality · 10 maintainers' guide
firebase.json         deploy config: ONLY the dashboard DB, codebase and Hosting site
firebase.emulators.json  local emulator config
```

## 3. Local setup

Requirements: Node 22, pnpm 10, Java 21 (for the emulators; firebase-tools 14 warns below 21).

```bash
pnpm install
pnpm --filter @myself-dashboard/core build     # other packages import its dist
pnpm -r test                                   # unit tests (core, functions, web)
```

Run the whole stack locally with synthetic data:

```bash
pnpm e2e:build                                 # core, functions, emulator web build
pnpm dev:emulators                             # terminal 1: Auth, Firestore, Functions, Storage
pnpm seed:emulators                            # terminal 2: rules, policy, versions, people, 64 sittings, a second study
pnpm --filter @myself-dashboard/web dev:emulators   # terminal 2: http://127.0.0.1:5173
```

The emulator build's sign-in page has an extra "Emulated Google account" form
(removed at compile time from production builds). Seeded accounts:

| Account | Role | Studies |
|---|---|---|
| `brainpopresearch@gmail.com` | Administrator | `demo` (the default) and `pilot` |
| `researcher@brainpop.example` | Researcher | `demo` and `pilot` (on its list) |
| `reviewer@brainpop.example` | Read-only reviewer | `demo` only |
| `stranger@gmail.com` | has an `owner` claim but is **not** on the access list → denied | none |

The second study, `pilot` ("Pilot of the new questions"), is seeded as the Studio
leaves one: a registry document and two Studio-published surveys with ten
sittings between them.

## 4. Configuration

### 4.1 Environment variables

| Where | Variable | Meaning |
|---|---|---|
| Web (build time) | `VITE_FIREBASE_CONFIG` | Web-app config JSON from the Firebase console. Set `authDomain` to the dashboard's own Hosting domain (`myself-research-dashboard.web.app`) so sign-in is same-origin. Public, not secret. |
| | `VITE_USE_EMULATORS` | `true` only for local/emulator builds. |
| | `VITE_DOWNLOAD_URL` | Optional override for the `downloadExport` URL. |
| | `VITE_STUDIO_URL` | MySelf Studio's survey list (default `https://faisalmushtaq.github.io/MySelf/researcher/#/surveys`), for Edit in Studio. |
| | `VITE_PARTICIPANT_URL` | The participant app (default `https://faisalmushtaq.github.io/MySelf/`), where every participant link starts (docs/12 §12.8). |
| Functions (`apps/functions/.env.<project>`) | `MYSELF_STUDY` | The **default** study, as the survey's functions use it (`ybm`; `demo` in the emulators). Every other study comes from the survey's registry (docs/12). |
| | `DASHBOARD_DATABASE` | Named database id (default `dashboard`). |
| | `DASHBOARD_ORIGINS` | Comma-separated browser origins allowed to call the functions. |
| | `DASHBOARD_ENFORCE_APP_CHECK` | `true` once App Check is configured. |
| Scripts | application-default credentials | `gcloud auth application-default login`. No key files. |
| | `FIRESTORE_EMULATOR_HOST`, `SEED_COUNT` | Emulator and seed size. |
| | `PLAYWRIGHT_CHROMIUM_EXECUTABLE` | Browser binary when `playwright install` is not possible. |
| GitHub | secret `FIREBASE_SERVICE_ACCOUNT` | Deploy credential (manual deploy workflow only). |
| | variable `DASHBOARD_FIREBASE_CONFIG` | Optional: the web config for production builds. When unset, the deploy reads it from the project's registered web app; a build without one is never published. |
| | secret `SURVEY_REPO_TOKEN` | Optional: read access to the survey repo for the vendored-code check. |

Nothing secret is needed by the dashboard at runtime.

### 4.2 Study settings (in the app)

Settings → Study settings (administrators), for the study on screen: required
levels, abandonment window, test-code patterns, reviewer free-text access, export
retention, time zone, too-fast threshold, active release. The default study's are
in `config/policy`, where they always were; another study's in
`studies/{study}/config/policy` once saved there, the default study's (with no
active version) until then. School names and year groups work the same way
(`config/groups`, `studies/{study}/config/groups`). Defaults and meaning are in
[05-plan.md §5.2](05-plan.md). Changing required levels needs a rebuild.

### 4.3 Study spaces and their access (in the app)

Studies are created, closed and reopened in MySelf Studio by a project owner;
the dashboard lists them from the survey's registry and shows the study switcher
in its header when a person may see more than one. **Settings → Study access**
(administrators) says who else may see each study other than the default one:
addresses and Google Workspace domains, never a public mail service as a domain.
Administrators see every study; everyone on the access list sees the default
study ([12 §12.4](12-studies-and-surveys.md)).

## 5. Deploying into `myself-research`

### 5.0 Automated first-time setup (GitHub Actions)

`.github/workflows/firebase-setup.yml` does everything below with the
`FIREBASE_SERVICE_ACCOUNT` secret — a JSON key for a service account with
**Editor**, **Cloud Run Admin** and **Cloud Functions Admin** (needed to make the
functions callable from browsers), plus **Cloud Datastore Owner** for the first
run only (creating the database; remove it afterwards) — in two stages chosen by
`MODE` in `.github/firebase-setup/request.env`. A change to that file runs the
workflow when it reaches `main` (merge a pull request that changes `MODE` or bumps
`REQUEST`); a change on any other branch runs nothing. It can also be started from
the Actions tab.

- **preflight** — read-only: confirms the key, lists databases, Hosting sites, web
  apps, sign-in settings, API-key restrictions, buckets, deployed functions (and
  any name clashes), the functions runtime account's roles, and whether the
  administrator account exists. Changes nothing.
- **setup** — creates the `dashboard` database (same location as `(default)`,
  delete-protected, point-in-time recovery, daily backups kept 7 days), the
  Hosting site, a "MySelf Research Dashboard" web app, adds the dashboard domains
  to the authorised sign-in domains (and to the browser key's referrers if it has
  any); deploys rules/indexes, the `dashboard` functions codebase and the Hosting
  site; registers the survey versions in `releases/`; makes
  `brainpopresearch@gmail.com` an Administrator (only if it is not one already);
  asks the deployed `onOpsRequest` function to summarise every existing sitting
  — inside Google Cloud, so no participant data passes through GitHub — and
  smoke-tests the site and the backend.

Every step is idempotent: re-running setup after fixing a problem is safe, and
re-running it later is how an update is deployed.

First deployed 28 September 2026 (run 36489628110): database `dashboard`
(europe-west2), site https://myself-research-dashboard.web.app, 22 functions in
codebase `dashboard`, 10 survey versions registered, existing sittings summarised.

### 5.1 By hand

One-time, by a project owner:

```bash
# 1. The dashboard's own database, in the SAME location as (default).
gcloud firestore databases create --database=dashboard --location=europe-west2 --project=myself-research
#    Recommended: point-in-time recovery and daily backups for review data.
gcloud firestore databases update --database=dashboard --enable-pitr --project=myself-research
gcloud firestore backups schedules create --database=dashboard --recurrence=daily --retention=7d --project=myself-research

# 2. A separate Hosting site (the survey's lab keeps the default site).
firebase hosting:sites:create myself-research-dashboard --project myself-research
#    (.firebaserc already maps the "dashboard" target to it.)

# 3. Authentication → Settings → Authorised domains: add myself-research-dashboard.web.app
#    Authentication → Sign-in method: Google must be enabled (the survey's researcher
#    view already uses it).

# 4. A web app config: Project settings → Your apps → Web app (reuse or add one), with
#    authDomain = myself-research-dashboard.web.app → VITE_FIREBASE_CONFIG.
```

Deploy (each touches only the dashboard's resources). **Deploy the functions
first, then the rules, then the web app** when a change spans them, as the
study-space change does: the new web app names a study in every call, which the
old functions would ignore, and the new rules read `config/access.defaultStudy`
(absent: `ybm`), which the old ones did not need.

```bash
pnpm deploy:rules          # firestore/dashboard.rules + indexes → "dashboard" DB only
pnpm deploy:functions      # codebase "dashboard" (bundled by build-deploy.mjs)
VITE_FIREBASE_CONFIG='{"apiKey":"…","authDomain":"myself-research-dashboard.web.app","projectId":"myself-research"}' \
  pnpm deploy:hosting      # Hosting site myself-research-dashboard
```

The deploying account needs the roles the survey documents for its own deploys
(`docs/13` §5.2.1 in the survey repo: Cloud Functions Admin, Service Account User,
Cloud Run Admin, Artifact Registry Writer) plus **Cloud Scheduler Admin**
(`cleanupExports`), **Eventarc Admin** for the first Firestore-trigger deploy,
**Cloud Datastore Owner** (or Index Admin) for indexes, and **Firebase Hosting
Admin**. It does **not** need Secret Manager: the dashboard has no secrets.

Then, once:

```bash
# 5. Register every published survey version (verifies each content hash).
node scripts/sync-releases.mjs --from ../MySelf/releases --project myself-research

# 6. Open the dashboard and sign in with brainpopresearch@gmail.com (you will see
#    "Access not granted" — that creates the account), then:
node scripts/bootstrap-admin.mjs --project myself-research --email brainpopresearch@gmail.com
#    add --domain <workspace-domain> if a managed BrainPOP Workspace domain exists.

# 7. Sign out and in again. Settings → Data maintenance → "Rebuild all summaries"
#    backfills every existing sitting (read-only against the survey's data).
```

Acceptance check after deploy: the Overview shows the expected session count;
`stranger` accounts are denied; a researcher can flag a session and see it in
"My activity"; an export downloads and appears in the audit log; the rules
tests pass against the deployed file (`pnpm test:rules`).

**Scale switch for fieldwork days:** cold starts cost a few seconds on the first
request. Setting `minInstances: 1` on `querySessions` and `getAnalytics` removes
that for a few pounds a month.

## 6. Authentication and roles

- **Who can sign in:** anyone with a Google account can *authenticate*; only
  accounts that are (a) on the access list — Settings → Access, stored in
  `config/access` — and (b) hold a role can *use* the dashboard. Both are enforced
  by the backend on every call and by `firestore/dashboard.rules` on every direct
  read. Survey devices (anonymous or `device: true`) are always refused.
- **Roles** are the survey's existing `role` custom claim: `owner` = Administrator,
  `researcher` = Researcher, `analyst` = Read-only reviewer. The capability matrix is
  `packages/core/src/roles.ts` (one table, used by backend, UI and tests).
- **Nobody grants themselves a role**: claims are set only by the Admin SDK
  (`setDashboardRole`, `bootstrap-admin.mjs`, or the survey's `setRole`). Rules deny
  every client write to `config/**` and `users/**`.
- **Which studies** ([12 §12.4](12-studies-and-surveys.md)): administrators see
  every study; everyone on the access list sees the default study (`ybm`); anyone
  else sees another study only when Settings → Study access lists their address or
  Workspace domain for it. Checked by the backend on every call (the study is a
  registered study and the caller may see it) and by the rules on every read under
  `studies/{study}/`. A role is the same in every study a person sees.

### Giving someone another study

1. They must already use the dashboard (access list and a role, above).
2. Settings → Study access → that study: add their address (or their Workspace
   domain). Save. It is audited as `study_access.changed` in that study's log.
3. They choose the study in the header's switcher (it appears once they may see
   two). Remove the address to take the study away; the next call and read are
   refused.

### Adding a researcher

1. Settings → Access: add their Google email (or confirm their Workspace domain is
   listed). Save.
2. Ask them to open the dashboard and sign in once. They will see "approved but has
   not been given a dashboard role yet" — that creates their account.
3. Settings → People and roles: enter their email, choose the role, **Grant role**.
4. They reload (or sign out and in). The change is audited as `role.changed`.

### Removing a researcher

1. Settings → People and roles → **Remove role** (revokes their refresh tokens; the
   backend refuses them within a minute).
2. Settings → Access: remove their email and save. The security rules read this
   list on every request, so direct reads stop at once too.

Do both. Their past audit entries, notes and flags remain, attributed to them.

## 7. Data model mapping

Every registered study has its own space: a sitting at `studies/{s}/sessions/{id}`
is summarised to the dashboard's `studies/{s}/sessionSummaries/{id}`, never into
another study's (docs/12 §12.3, §12.5).

| Survey `(default)` `studies/{s}/sessions/{id}` | Dashboard `studies/{s}/sessionSummaries/{id}` |
|---|---|
| `sessionId` | `sessionId` |
| `studyCode` | `studyCode` (masked for reviewers by the API), `site` (its letters) |
| `deviceId` | `deviceId` (hidden from reviewers; dropped from de-identified exports) |
| `releaseHash`, `releaseKey` | same, plus `releaseVersion`, `releaseKnown` (the study's registry); the **survey** is its release's `release.assessment`, worked out when rows are built, never stored |
| `startedAt`, `completedAt` (device clock) | same |
| max(`events[].tWall`) | `lastActivityAt`; latest response → `lastResponseAt` |
| `receivedAt` (server, last upload) | `receivedAt`; first one seen → `firstReceivedAt` |
| `complete` / `session.completed` | `terminal` |
| `quarantined`, missing chunks | `quarantined`, `unreadable` → Invalid marker |
| `provenance` | `provenance` |
| `events[]` | never copied. Replayed into `counts`, `requiredCompletion`, `estimated`, `sections`, `missingRequiredKeys`, `invalidKeys`, `lastPresentedKey`, `finalSectionKey`, `warnings`, and `items[]` (per-question outcome code + stored code/number for non-identifying, non-free-text answers) |
| `session.completed.totalMs/foregroundMs` | `durationMs`, `foregroundMs`; first→last event → `wallClockMs` |

Dashboard-only collections: `config/access` (with `defaultStudy`), `config/policy`,
`users/{uid}` (with the study last chosen), `studies/{s}/config/{access,policy,groups}`
(another study's own), `studies/{s}/releases`, `releaseManifests`, `meta/freshness`,
`reviews(+notes)`, `savedViews`, `exportJobs`, `auditLog` — shapes in
[02 §2.3](02-architecture.md) and [12 §12.3](12-studies-and-surveys.md) —
and, for scoring ([08](08-scoring.md)), `config/groups` (school names, year-group
sources and rules, minimum group size) and `studies/{s}/scoringSchemes/{key}`
with every saved version under `…/versions/{version}`. Neither is readable or
writable by a client (the rules' default deny); both go through audited calls.

## 8. Indexes

`firestore/dashboard.indexes.json` (deployed with the rules):

| Collection | Fields | Used by |
|---|---|---|
| exportJobs | requestedBy ↑, createdAt ↓ | Reports, notifications, export progress |
| auditLog | actorUid ↑, at ↓ | "My activity" |
| auditLog | action ↑, at ↓ | Audit filter (administrators) |
| auditLog | actorUid ↑, action ↑, at ↓ | "My activity" filtered by action |
| auditLog | target.id ↑, at ↓ | audit trail of one session |
| savedViews | ownerUid ↑, updatedAt ↓ / shared ↑, updatedAt ↓ | Saved views |

Field overrides exempt `sessionSummaries.items`, `.sections` and
`releaseManifests.manifestJson` from indexing (large, never queried). Session
lists and metrics need no composite indexes: they are computed server-side
(02 §2.4).

## 9. Security rules

`firestore/dashboard.rules` governs **only** the `dashboard` database. Summary:
every rule under `studies/{study}/` asks `studyMember(study)` — a member who is an
administrator, or the study is the default one, or its own list names them;
members read versions, freshness, reviews and notes of the studies they may see;
nobody reads summaries or manifests directly; saved views are the only
client-written collection (owner-only, `request.time` stamps, sharing only for
researchers/administrators, no search text); export jobs readable by requester or
administrator; audit log readable by administrators (all) or its subject (own),
never writable; a study's list and settings readable by administrators, written by
nobody. Everything else is closed. The rules learn the default study from
`config/access.defaultStudy` (absent: `ybm`).

Tests: `pnpm test:rules` (36 cases: outsiders of every kind, each role, malicious
writes, self-granted roles, forged owners and timestamps, audit tampering, and
study spaces — a researcher of one study reads nothing of another, lists by
address and by domain, an unlisted study, lists never written from a browser).

**Survey-side dependency:** exports live in the project's single Storage bucket
under `dashboard-exports/`. They are private because the survey's `storage.rules`
end in a catch-all deny. If those rules are ever loosened, add an explicit
`match /dashboard-exports/{p=**} { allow read, write: if false; }` there.

## 10. Export security model

1. Preview (`previewExport`) shows type, count, date range, filters, versions,
   fields, free text, identifiers, format, filename and warnings.
2. Sensitive (row-level) exports require an explicit confirmation tick.
3. `createExport` re-parses the request, re-applies the caller's role
   (`authoriseExport`), audits refusals, generates the file on the server in batches
   (progress in the job document), stores it privately, and audits success.
4. `downloadExport` verifies the ID token (revocation checked), current access,
   ownership (or administrator), status and expiry, streams the file with
   `no-store`, and audits every download and refusal.
5. `cleanupExports` deletes files after `exportRetentionHours` (default 24 h).
6. Never exported, for any role: names, dates of birth, home addresses, UPNs, NHS
   numbers and the secret-code answers. Session exports carry identifiers **by default** (participant
   code, wave, session id; study code where the role allows), because the study
   links these data to other records; ticking off "Include identifiers" gives a
   de-identified copy (labels P0001…, times cut to the day, no session ids or study
   codes). Free text only when asked and allowed; JSON only for administrators. CSV
   cells are formula-neutralised; XLSX cells are typed values, never formulas.
7. The default session format is a BIDS dataset (zip) built with the survey's own
   data layer, so participant codes, waves and scores match the survey's export.
   An export is of the study on screen, filed in its `exportJobs`; its file name
   starts `myself_<study>_` (then the survey, when one is chosen), and the BIDS
   dataset's name, README and `export_manifest.json` carry the study and survey.
   With identifiers, `linkage.tsv` maps each BIDS subject/session to the codes and
   is listed in `.bidsignore`; `export_manifest.json` holds a SHA-256 per file.

## 11. Testing

| Suite | Command | What |
|---|---|---|
| Unit | `pnpm -r test` | 399: 348 core (completeness, statuses, filters and the survey filter, dates/DST, query, analytics, questions/versions, exports, CSV injection, roles, study access and ids, 20k-session performance, real YBM manifests, figures, scoring schemes and engine, benchmarks, school reports, the codebook and the quality review against every real survey version) + 34 functions (access decisions, allowed origins, release verification, per-study paths, encoders, PDF reports) + 17 web (components, Survey versions, the study on every call, the survey filter) |
| Rules | `pnpm test:rules` | 36 emulator tests (Firestore emulator) |
| Integration | `pnpm test:integration` | 55 backend tests against Auth/Firestore/Storage emulators with real Google-provider ID tokens, 11 of them on study spaces and surveys |
| End to end | `pnpm e2e:build && pnpm test:e2e` (`E2E_PORT=4183` if 4173 is taken) | 13 Playwright tests: the brief's research journey, publication figures in every format, reviewer restrictions, participants, administrator screens and empty states, scores and school reports, scoring changes, the codebook and quality review, axe WCAG 2.1 AA on the main screens, and a second study space switched to, filtered by survey, and refused to a reviewer |
| Privacy lint | `pnpm lint:privacy` | no console logging or analytics in the web app |
| Drift | `pnpm check:vendored ../MySelf` | the vendored evaluator and data layer still match the survey |

CI (`.github/workflows/ci.yml`) runs all of these on every push.

## 12. Rollback

| What | How |
|---|---|
| Web app | Firebase console → Hosting → `myself-research-dashboard` → Release history → ⋮ → Roll back (instant, no rebuild); or `git checkout <previous tag>` and `pnpm deploy:hosting`. |
| Functions | `git checkout <previous tag> && pnpm deploy:functions`. Container images are kept per the project's artifact policy (survey docs/13 §6). |
| Rules / indexes | Console → Firestore → `dashboard` → Rules → history → restore; or redeploy the previous `firestore/dashboard.rules`. |
| Summaries | Derived. Settings → Rebuild all summaries (or `rebuildSummaries`), per study. |
| Several studies | Redeploy the previous functions, rules and web app. What this change added — `studies/{study}/config/*`, `users/{uid}.study`, `config/access.defaultStudy`, other studies' spaces — is additive and the previous build ignores it (docs/12 §12.10). |
| Reviews, notes, views, audit | Primary dashboard data: restore with PITR / scheduled backups (§5 step 1). |
| Remove the dashboard entirely | Delete the `dashboard` functions codebase (`firebase functions:delete <names> --region europe-west2`), the Hosting site, and the database (`gcloud firestore databases delete --database=dashboard`). The survey is untouched: nothing in this repository writes to `(default)`. |

## 13. Known limitations

- Figure PDFs set text in the standard Helvetica font without embedding it;
  embed fonts in Acrobat or Illustrator if a journal's checker requires it
  ([07-figures.md](07-figures.md) §7.6).

- Deployed to `myself-research` (§5.0). Later changes reach production only when
  the "Firebase setup" workflow is run again (§5.0); nothing deploys on push.
- Scores: RCADS T-score norms are not included; the SWEMWBS bands are adult-
  derived and the SDQ British norms date from 1999; every cut-point and norm is
  shipped unverified until an administrator checks it (docs/08 §8.6). The
  survey's own SWEMWBS and STAI-5 scoring is blank before r7.2.0 (S6) and its
  RCADS subscales swap items 18 and 24 before r7.3.0 (S8); its SDQ and RCADS
  totals were blank in every release until its reading was fixed (S7). All
  three are fixed in the survey; the dashboard is the scoring source for all
  data and exports only its own scores (docs/08 §8.5).
- Data quality (docs/09): up to r7.3.0 the SDQ's wording mixes the 11–17 and
  adult forms (from r8.0.0 each age gets its own form, and the 18+ form is scored
  without bands) and per-app "time in one go" code 1 changed meaning in r5.0.0 —
  both need a decision before analysis. Every new survey version must have its new
  questions named in `packages/core/src/codebook/names.ts`; the Codebook page
  reports any that are not.
- From survey version 8.0.0 (D-52) there is no secret code: participants give
  their home address (identifying, never shown or exported here; codebook name
  `home_address`), and the survey derives the participant ID from name and date
  of birth (`P` + ten characters). A later sitting under another form of a name
  arrives as a new participant until a correction joins the two in the survey's
  Linkage tab. Twins now get separate IDs.
- Twins who share a secret code (survey versions up to 7.3.0) are detected by the survey's own ingest, which
  compares sittings collected under the same survey version. Twins who sat
  different versions are not detected automatically; the Participants page's
  "two sittings within a day" check catches the common case (twins sitting
  together), and the survey's Linkage tab is where they are separated.
- Two different young people with the same first name, last name and date of
  birth get one ID (from 8.0.0). The survey's ingest (survey D-111) flags an ID
  whose own sittings overlap in time or fall at two sites on the same day; the
  Participants page lists it with the reason. It is resolved in the survey's
  researcher tool: "Separate them", or "They're the same person".
- The Participants page and exports read every sitting to link them (cached for
  five minutes); "Re-link now" forces a fresh read.
- Browser tests run Chromium only here; WebKit/Firefox should be added to CI.
- The Hosting security headers (CSP, HSTS, frame-ancestors) in `firebase.json` are
  not applied by the emulators, so they have not been exercised against a live
  site. After the first deploy, sign in, open a session and run an export with the
  browser console open: a CSP violation there names the host to add.
- In-memory aggregation is designed for ≤ 20,000 sittings per study (tested); past
  ~50k, move aggregation to the Firestore→BigQuery extension.
- A removed role stops backend access within a minute; direct Firestore reads by an
  already-issued token continue until it expires (≤ 1 h) **unless** the email is
  also removed from the access list (effective immediately). Hence "do both" (§6).
- PDF reports use the built-in Helvetica (Windows Latin-1): characters outside it
  (for example emoji or non-Latin scripts in free text) are drawn as "?", and the
  report then says so. CSV/XLSX/BIDS exports carry full Unicode.
- Completion time uses the device's monotonic duration and excludes resumed
  sittings; `firstReceivedAt` for sittings that pre-date the dashboard is the
  backfill time (flagged `backfilled`). Device wall clocks can be wrong (flagged
  `clock_ahead` when detectably so).
- Notifications are in-app only (no email/push). No free-text search, by design.
- Light theme only (the survey style guide defines no dark theme).
- Every dashboard member sees the default study (`ybm`): its access list is the
  dashboard's own. And the survey's own rules let every `owner`, `researcher`
  and `analyst` claim read every study's raw sittings; the dashboard's per-study
  access narrows the dashboard only (docs/12 §12.4, §12.11).
- A study's title is public to anyone who knows its id (the survey's registry is
  readable by `get`), so titles are written for the public.
- The existing `apps/researcher` view in the survey repo still reads raw logs
  directly (audit F1); see recommended change S1.

## 14. Recommended next steps

1. Decide the open questions in [05-plan.md §5.3](05-plan.md) (test-code prefix,
   abandonment window, reviewer free text, Workspace domain).
2. Survey-side changes S1–S5 ([04-risks.md §4.2](04-risks.md)), S1 first.
3. Enable App Check for the web app, then `DASHBOARD_ENFORCE_APP_CHECK=true`.
4. Versions published in MySelf Studio register themselves (docs/11). Releases
   committed to the survey's `releases/` outside Studio still need the sync
   script or Settings → Survey versions.
5. Add WebKit to the e2e matrix; add a physical-tablet accessibility pass
   (VoiceOver), as the survey does for iPads.
6. Consider email digests of sessions needing review during fieldwork.
7. Confirm the study-space decisions in [12 §12.11](12-studies-and-surveys.md):
   whether every dashboard member should see `ybm`, and whether raw sittings
   should be readable per study in the survey too.
