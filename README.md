# Document Version Control portal

Companies write, review, publish and track acknowledgement of their policy documents. Companies sign themselves up,
wait for approval, then add their own employees, departments and roles.

Built with Vite + React, an Express server (`server.ts`) / Vercel functions (`api/`), **MongoDB** (data) and Firebase
Authentication (logins).

## What it does

- **Documents**: create or upload, edit, keep every version, compare, submit for review, approve or reject, publish.
- **Acknowledgements**: people confirm they have read a published version; compliance views show who has not.
- **Suggestions and re-review**: readers suggest changes; documents come up for review on their due date.
- **File Library**: everyone's own folders and files (Word, PDF, text, Markdown, video), private until shared with a
  department or the company, with search, preview and a 30-day Trash. Authors can start a document or a new version
  from a Library file.
- **Home**: what is waiting for you (to acknowledge, to review, to revise, due for review).
- **Ask HR** (optional AI): read-only answers about the documents the person may read.
- **Administration**: users, departments, roles and permissions, company details, audit trail.
- **Platform administration**: approve, suspend or delete companies.

## Setup

1. Create a Firebase project with **Authentication (Email/Password)**; put the web config in
   `firebase-applet-config.json`.
2. Create a service account key (Project settings > Service accounts) and set `FIREBASE_SERVICE_ACCOUNT_JSON`.
3. Create a MongoDB database and set `MONGODB_URI` (see `.env.example` for every setting).
4. Make yourself platform admin (can approve companies):
   `npx tsx scripts/make-platform-admin.ts you@example.com --create 'a-strong-password'`
5. `npm install && npm run dev`

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Server with the Vite dev middleware (reads `.env`) |
| `npm run build` / `npm start` | Production build and run |
| `npm run lint` | Type check |
| `bash scripts/run-tests.sh` | All tests |
| `npm run schema:doc` | Regenerate `docs/DATABASE_SCHEMA.md` |
| `npm run migrate:mongo -- --dry-run` | Copy Firestore data into MongoDB (never deletes) |

## Roles and security

- Default roles: Company Admin, Head HR, HR, Approver / Founder, Department Head, Employee. Companies can create their
  own from the permission list in `shared/permissions.ts`. Nobody can grant a permission they do not hold.
- The server writes `cid / cs / perms / adm` claims onto each user's token; every API route trusts only those, so one
  company cannot read another's data.
- Saved roles and companies may still list permissions or modules of removed features. They grant nothing.

## Database

- Every API module calls `adminDb()`, a Firestore-shaped adapter over MongoDB (`api/_lib/mongoFirestore.ts`). Without
  `MONGODB_URI` the server falls back to Firestore.
- The browser reads and writes through `POST /api/tenant/data-*` (`api/_lib/dataApi.ts`). Open screens re-check every
  20 seconds, on focus and after the user's own saves.
- One schema per collection in `api/_lib/schemas/`, listed in [`docs/DATABASE_SCHEMA.md`](docs/DATABASE_SCHEMA.md).
  Collections of removed features are left in the database untouched.

## Uploaded files

Files are stored on the server's disk in `data/uploads` (keep it on persistent storage and back it up). Links are signed
(`api/_lib/storageToken.ts`) and open only the exact file they name. PDFs, images, audio, video and text open in the
browser; everything else downloads (`api/_lib/storageFiles.ts`). Upload and file routes exist in `server.ts` only, not in
the Vercel functions.

### File Library

Library files are stored in `data/library` (change with `LIBRARY_DIR`). Back it up along with `data/uploads`. The size limit
is 100 MB per file (`LIBRARY_MAX_BYTES`); a proxy such as Nginx must allow uploads that large (`client_max_body_size 100m;`).
Preview and download links last one hour and access is checked again every time they are opened. Files over 70 MB cannot be
turned into a document. Uploads do not work on Vercel, which has no permanent disk.

## Daily jobs

- **Digest**: call `GET /api/assistant/daily?key=$CRON_SECRET` once a day from a scheduler such as cronjob.org (the key
  can also be sent as `Authorization: Bearer` or `x-cron-key`). Add `&dry=1` to preview. People who publish documents are
  emailed versions waiting for review, policies due and low acknowledgement; everyone is emailed their overdue
  acknowledgements. No AI is used.
- **Re-review reminders**: the Node server checks shortly after start and then every 24 hours.

## Other

- **Founders Dashboard feed**: `GET /api/founder/metrics`, protected by `FOUNDER_METRICS_KEY`.
- **Deploy**: `.github/workflows/deploy.yml` deploys `main` to staging and `production` to live, using
  `scripts/deploy.sh` and PM2 (`ecosystem.config.cjs`).
- Older files in `docs/` (pitch, roadmap, architecture) describe the earlier all-module HR portal.
