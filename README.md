# LubiLedger

Shared bookkeeping for the family copra business: two farm funds (Mainit, Compol), nine heir
wallets, quarterly reports. One editor records, everyone else views. Works on cheap Android
phones and with poor signal.

See [BRIEF.md](BRIEF.md) for the full specification.

## Decisions confirmed by the owner

- The **admin and the editor** can both add, edit and delete entries. To change this, edit the one
  function `can_write_entries()` in [the migration](supabase/migrations/20261231000000_lubiledger.sql).
- The accounting year is the calendar year (Q1 = Jan–Mar, Asia/Manila time).
- Real admin and editor emails: still to be provided (placeholders `ADMIN_EMAIL`, `EDITOR_EMAIL`).

## What's where

| Path | What it is |
|---|---|
| `src/` | The app (React + TypeScript + Tailwind) |
| `src/i18n/en.ts` | Every word the app shows (add Bisaya here later) |
| `src/screens/` | One file per screen |
| `src/lib/ledger.ts` | Balance logic (mirrors the database rules) |
| `src/lib/api.ts`, `src/lib/demo.ts` | Real database calls, and the demo stand-in |
| `supabase/migrations/` | Database tables, rules, permissions and functions |
| `supabase/tests/` | Tests proving the database rules (run without Docker) |
| `supabase/functions/invite-user/` | Server function that emails invites |
| `scripts/seed-users.mjs` | One-time: invites the admin and the editor |

## Commands

```powershell
npm install
```

```powershell
npm run dev
```

```powershell
npm test
```

`npm run dev` starts the app at http://localhost:5173. `npm test` runs all tests, including the
database rule tests (no Docker needed: they use an in-memory Postgres).

### Try it now: demo mode

Until the Supabase settings are filled in, the app runs in **demo mode** (yellow banner at the top):
sample data kept in your browser only, following the same rules as the real database. Sign in with
`admin@demo`, `editor@demo` or `viewer@demo` to see each role. Settings → "Reset demo data" starts over.

---

## One-time setup (owner, about 20 minutes)

### 1. Create the Supabase project (the database)

1. Go to https://supabase.com and sign in (GitHub sign-in is fine). Click **New project**.
2. Name: `lubiledger`. Pick a strong database password and save it in your password manager.
   Region: **Southeast Asia (Singapore)**, the closest to the Philippines. Click **Create new project**.
3. When it's ready, open **SQL Editor** (left menu) → **New query**. Open the file
   `supabase/migrations/20261231000000_lubiledger.sql`, copy all of it, paste it in, click **Run**.
   You should see "Success. No rows returned".
4. **Authentication → Sign In / Providers**:
   - Turn **off** "Allow new users to sign up". (Only invited people may log in.)
   - Make sure **Email** is enabled. You can turn off "Confirm email": invites already confirm it.
   - **Authentication → Emails → Magic Link**: add the line `Or type this code in the app: {{ .Token }}`
     to the template. Phones with the app installed sometimes open links in the browser instead of the
     app; the code lets people sign in inside the app.
5. **Authentication → URL Configuration**:
   - **Site URL**: your Vercel address from step 3 below (for now `http://localhost:5173`).
   - **Redirect URLs**: add `http://localhost:5173` and, later, your Vercel address.
6. **Project Settings → API**: copy the **Project URL** and the **anon public** key. You'll paste them
   in steps 2 and 3. Also note the **service_role** key: it is secret, never put it in the app or in git.

### 2. Connect the app on this computer

Copy `.env.example` to `.env.local` and paste the Project URL and anon key into it. Then run
`npm run dev` and open http://localhost:5173. The page should say "Connected settings found".

### 3. Put it online with Vercel

1. Go to https://vercel.com and sign in with GitHub.
2. **Add New… → Project**, choose `arkycabrera/lubiledger`, click **Import**. Vercel detects Vite.
3. Open **Environment Variables** and add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (same
   values as `.env.local`). Click **Deploy**.
4. Copy your site's address (like `https://lubiledger.vercel.app`) into Supabase's **Site URL** and
   **Redirect URLs** (step 1.5).

### 4. Deploy the invite function

Claude can run these for you. You'll be asked to log in to Supabase in the browser once:

```powershell
npx supabase login
```

```powershell
npx supabase link --project-ref pzbxmcdiqwlkpgrutnrj
```

```powershell
npx supabase functions deploy invite-user
```

Our project: `pzbxmcdiqwlkpgrutnrj` (region ap-northeast-2, Seoul), at `https://pzbxmcdiqwlkpgrutnrj.supabase.co`.

### 5. Invite the admin and the editor

Run this on your own computer (it uses the secret service_role key, which must stay private):

```powershell
$env:SUPABASE_URL="https://pzbxmcdiqwlkpgrutnrj.supabase.co"; $env:SUPABASE_SERVICE_ROLE_KEY="paste-service-role-key"; $env:ADMIN_EMAIL="arky@example.com"; $env:EDITOR_EMAIL="wife@example.com"; $env:SITE_URL="https://lubiledger.vercel.app"; npm run seed:users
```

Both get an email with a sign-in link. Everyone else is invited from the app's **People** screen.

> Supabase's built-in email sender only allows a few emails per hour. That's enough for a family,
> but if links stop arriving, set up custom SMTP under **Authentication → Emails**.

---

## How the rules are enforced

All rules live in the database, so they hold even if someone calls the API directly:

- Row Level Security on every table. Invited people can read everything; nobody writes tables directly.
- All changes go through database functions (`create_entry`, `create_transfer`, `edit_transfer`,
  `delete_transfer`, `sync_entries`, …) that check the role first.
- No negative balance at any point in time, including for backdated entries, edits and deletes.
  Errors are written for people, e.g. "Not enough in Mainit. Available: ₱12,400.00."
- Transfers are always two linked entries, created, edited and deleted together.
- Nothing is hard-deleted. Every change writes a history row with before/after and who did it.
- Offline entries sync idempotently; ones that would overdraw land in "Needs review".

## Milestones

1. ✅ Setup: scaffold, Tailwind, lint, PWA shell, README
2. ✅ Database: tables, seed accounts, RLS, triggers, RPCs, rule tests
3. ✅ Auth and roles: magic-link login (plus email code), People screen, role-based screens
4. ✅ Core entries: home, account detail, add/edit/delete/restore, history, needs-review screen
5. ⬜ Quarterly report and CSV/XLSX export
6. ⬜ PWA and offline queue, needs-review flow, sync status
7. ⬜ Polish and family trial
