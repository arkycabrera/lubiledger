# LubiLedger: Build Brief

Repo: `arkycabrera/lubiledger`
Audience: Claude Code, building for a non-developer owner. Explain decisions briefly, run things yourself where possible, and tell the owner exactly what to click when manual steps are needed (Supabase, Vercel).

---

## 1. What this is

A shared bookkeeping PWA for a family copra business in Camiguin, Philippines. The family owns two coconut farms and keeps separate money pots for each, plus a personal "wallet" for each of nine heirs. One person (the owner's wife) records everything; everyone else can only view.

**Primary goal:** let the family track money per farm, per heir, and see quarterly earnings.

**Adoption is the real risk.** The UI must be simple, big-buttoned, fast on a cheap Android phone, and usable with poor signal.

---

## 2. Stack

- Vite + React + TypeScript
- Supabase (Postgres, Auth, Row Level Security, an Edge Function for invites)
- Vercel hosting
- PWA: `vite-plugin-pwa` (service worker, manifest, installable)
- Offline queue: IndexedDB (use `idb`)
- Tailwind CSS for styling
- Export: CSV and XLSX (SheetJS)
- Tests: Vitest for logic, plus SQL tests for the database rules

---

## 3. Accounts

There are 11 accounts in a single `accounts` table:

| Type | Names |
|---|---|
| `fund` | Mainit, Compol |
| `wallet` | Crisologo, Jacobo, Phyllis, Joel, Baldwin, Irmore, Babylane, Elsie, Alexis |

Seed these. Keep the design generic so a third farm or another heir can be added later by an admin without code changes.

### Rules by account type

| Entry kind | Allowed on | Effect on balance |
|---|---|---|
| `income` | fund | + |
| `expense` | fund | − |
| `transfer_out` | fund | − |
| `transfer_in` | wallet | + |
| `withdrawal` | wallet | − (money leaves the system, e.g. cash handed to the heir) |

Every entry has a free-text **description** (required for all kinds) and an **entry date**.

### Transfers

A transfer moves money from a fund to a wallet. It is stored as **two linked entries** sharing a `transfer_group_id`: one `transfer_out` on the fund and one `transfer_in` on the wallet. They are created, edited, and deleted together, always atomically (one database function, one transaction). Wallets can only be funded by transfers. There is no wallet-to-wallet or wallet-to-fund transfer.

---

## 4. Users and roles

| Role | Who | Can do |
|---|---|---|
| `admin` | The owner (Arky) | Everything the viewer can, plus invite/remove users and change roles |
| `editor` | The owner's wife | Add, edit, delete entries; resolve flagged entries |
| `viewer` | Everyone else | Read everything (all funds, wallets, entries, history), export reports. No add/edit/delete controls shown. |

- **Everyone sees everything.** No per-heir restrictions.
- **Invite-only.** Nobody can sign up on their own. Only emails in an `invites` table can log in. Disable public sign-ups in Supabase and also reject non-invited emails with a trigger on `auth.users` as a second layer.
- **Login:** email magic link only. No passwords.
- The admin can change a role later (for example, promote a second editor). That must be a settings change, not a code change.
- Seed with placeholders: `ADMIN_EMAIL` and `EDITOR_EMAIL` as environment variables or a seed script argument. Ask the owner for the real addresses.
- Every authenticated user has a `profiles` row with a display name, because history shows who made each change.

**All permissions must be enforced by Row Level Security and database functions, not only hidden in the UI.** A viewer calling the API directly must be unable to write anything.

---

## 5. Data model

Amounts are stored as **integer centavos** (`bigint`), never floats. Display as ₱ with thousands separators and two decimals.

```sql
profiles (
  id uuid pk references auth.users,
  email text unique not null,
  display_name text,
  role text check (role in ('admin','editor','viewer')) not null,
  created_at timestamptz default now()
)

invites (
  email text pk,
  role text check (role in ('admin','editor','viewer')) not null default 'viewer',
  invited_by uuid references profiles(id),
  created_at timestamptz default now()
)

accounts (
  id uuid pk default gen_random_uuid(),
  type text check (type in ('fund','wallet')) not null,
  name text not null unique,
  sort_order int not null default 0,
  archived boolean not null default false
)

entries (
  id uuid pk default gen_random_uuid(),
  client_id uuid unique not null,            -- generated on the phone; makes offline sync idempotent
  account_id uuid not null references accounts(id),
  kind text check (kind in ('income','expense','transfer_out','transfer_in','withdrawal')) not null,
  amount_centavos bigint not null check (amount_centavos > 0),
  description text not null check (length(trim(description)) > 0),
  entry_date date not null,                  -- Asia/Manila calendar date
  transfer_group_id uuid,                    -- shared by the two halves of a transfer
  status text check (status in ('posted','needs_review')) not null default 'posted',
  review_note text,
  created_by uuid not null references profiles(id),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid references profiles(id)
)

entry_history (
  id uuid pk default gen_random_uuid(),
  entry_id uuid not null references entries(id),
  action text check (action in ('create','edit','delete','restore','resolve')) not null,
  before jsonb,
  after jsonb,
  changed_by uuid not null references profiles(id),
  changed_at timestamptz not null default now()
)
```

### Balances

- An account's balance = sum of its entries where `status = 'posted'` and `deleted_at is null`, with signs from the table in section 3.
- Provide a view or function `account_balance(account_id)` and a function for the running balance over time.
- Order entries by `entry_date`, then `created_at`.

---

## 6. Rules enforced in the database

Implement these as Postgres functions and triggers, with tests.

1. **No negative balances, ever.** A new or edited `expense`, `transfer_out`, or `withdrawal` is rejected if it would make the account's balance negative **at any point in the timeline**. This matters for backdated entries: check the whole running balance from the entry's date onward, not just today's balance.
2. **Edits and deletes can't break later balances.** Deleting an old income entry, or reducing its amount, is rejected if it would push any later running balance below zero. The error message must say which later entry would be affected.
3. **Account/kind rules** from section 3 are enforced (e.g. no `income` on a wallet).
4. **Transfers are atomic and paired.** Provide RPC functions `create_transfer`, `edit_transfer`, and `delete_transfer`. Editing the amount or date changes both halves. Client code never writes half a transfer.
5. **Nothing is ever hard-deleted.** "Delete" sets `deleted_at` and `deleted_by` and writes a history row. Deleted entries are hidden by default, with a "show deleted" toggle.
6. **Every create, edit, delete, restore, and resolve writes an `entry_history` row** containing the full before and after as JSON, the user, and the timestamp. Do this in a trigger or inside the RPC functions so it can't be skipped.
7. **Only the `editor` role may write entries.** Admin manages users and accounts but does not edit entries. If the owner wants the admin to also edit entries, that's a one-line policy change, so keep the policy easy to find. The wife is the sole editor for now.
8. Use RLS on every table. Viewers get `select` only.

Provide clear, human-readable error messages from the database, such as: "Not enough in Mainit. Available: ₱12,400.00."

---

## 7. Offline behavior

The editor must be able to add entries with no signal and have them sync later.

- Entries created offline are saved in an IndexedDB queue with a client-generated `client_id` (UUID) and show immediately in the UI with a small "waiting to sync" marker.
- On reconnect (and on app open), the queue is sent in order to a `sync_entries` RPC. It is **idempotent** on `client_id`, so retries never create duplicates.
- **Conflict handling:** if a queued entry would overdraw a balance once it reaches the server (for example, two devices both spent from the same fund while offline), the server **does not drop it**. It stores the entry with `status = 'needs_review'`, a `review_note`, and **excludes it from balances** until resolved.
- A "Needs review" banner and screen let the editor fix the amount or date, or discard (soft delete) the entry. Resolving writes a history row.
- For a flagged transfer, both halves are flagged together.
- Viewers need offline **reading** of the last-synced data (cache with the service worker plus a local copy of the latest data), but they never queue writes.
- Show a clear connection and sync status indicator (online, offline, N waiting to sync, last synced time).
- Edits and deletes of existing entries require a connection (only **new** entries work offline). This keeps conflict handling manageable.

---

## 8. Screens

Mobile first, designed around one thumb. Minimum tap target 48px. Large type. Avoid typing where a picker works.

1. **Login:** email field, "Send me a link". Friendly message if the email isn't invited.
2. **Home:**
   - Two big fund cards (Mainit, Compol) with current balance.
   - A "Heir wallets" section listing all nine with balances.
   - Total across everything at the top.
   - For the editor: a prominent **+ Add** button (income, expense, transfer to heir, wallet withdrawal).
   - "Needs review" banner when applicable.
3. **Account detail** (fund or wallet): balance, entries newest first with date, description, signed amount, and running balance. Filter by quarter. Tap an entry for details and **history**.
4. **Add entry** (editor only): a short form. Pick the kind, amount (numeric keypad), date (defaults to today), description. For transfers, pick the fund and the heir. Show the available balance live and block submit with a clear message if it's too much. Target: under 15 seconds from open to saved.
5. **Entry detail:** shows all fields, who created it, and the full history of changes. Editor sees Edit and Delete. Viewers see read-only.
6. **Quarterly report:**
   - Pick a year and quarter (calendar quarters: Jan–Mar, Apr–Jun, Jul–Sep, Oct–Dec, in Asia/Manila time).
   - Per fund: opening balance, income, expenses, transfers to heirs, closing balance, and net (income minus expenses).
   - Comparison against the previous quarter.
   - Heir wallets for the quarter: opening balance, received, withdrawn, closing.
   - Expense breakdown grouped by description is not available, since categories were not requested. Keep descriptions free text. (Optional later: a category field.)
   - **Export** to CSV and XLSX. Available to all roles.
7. **People** (admin only): invite by email with a role, change roles, remove access.
8. **Settings:** display name, sign out, install-app hint, app version.

---

## 9. Localization and formatting

- English labels for now. Put **all** user-facing strings in one file (e.g. `src/i18n/en.ts`) so Bisaya can be added later without touching components.
- Currency: Philippine peso `₱`, formatted via `Intl.NumberFormat('en-PH')`.
- Dates: store as `date` in Asia/Manila. Display like "12 Mar 2027". Never let UTC conversion shift an entry to the wrong day or quarter.

---

## 10. PWA requirements

- Installable: manifest with name "LubiLedger", short name "LubiLedger", maroon or coconut-brown theme color, 192 and 512 icons plus a maskable icon. Create a simple placeholder icon (a coconut or a ledger mark).
- Service worker: precache the app shell, runtime-cache API reads.
- Standalone display, portrait orientation.
- A small "Add to Home Screen" hint for Android and iOS Safari, shown once and dismissible.
- Lighthouse PWA check should pass. Keep the bundle lean for low-end Android phones.

---

## 11. Milestones

Work one milestone at a time. After each, summarize what changed, give the owner a way to try it, and commit.

1. **Setup:** repo scaffold, Tailwind, lint, Vercel connection, Supabase project, environment variables, README with setup steps. Walk the owner through the Supabase and Vercel steps.
2. **Database:** all tables, seed accounts, RLS, triggers, RPCs, and SQL tests for rules in section 6, especially negative-balance checks, backdating, and edit/delete blocking.
3. **Auth and roles:** invite-only magic link login, profiles, People screen, role enforcement. Verify a viewer cannot write via the API.
4. **Core entries:** home, account detail, add/edit/delete for income, expense, transfer, withdrawal, entry history view.
5. **Quarterly report and export:** report screen, previous-quarter comparison, CSV and XLSX export.
6. **PWA and offline:** installability, offline queue, idempotent sync, needs-review flow, sync status indicator.
7. **Polish and trial:** accessibility pass, low-end phone performance check, empty states, friendly errors, then a trial with the family and a fix list.

---

## 12. Acceptance checklist

- [ ] A viewer account sees all data and has no write controls; direct API writes are rejected.
- [ ] A signed-in, uninvited email cannot get in.
- [ ] A transfer from Mainit to a heir lowers Mainit and raises the wallet by the same amount, and the two entries cannot be separated.
- [ ] A transfer, expense, or withdrawal larger than the balance is blocked with an "Available: ₱X" message.
- [ ] Deleting an old income entry that later spending depends on is refused with an explanation.
- [ ] Edited and deleted entries remain visible in history with before and after values and who did it.
- [ ] An entry added in airplane mode appears immediately, syncs once on reconnect, and is never duplicated.
- [ ] Two offline entries that together overdraw land in "Needs review" instead of vanishing.
- [ ] Quarterly report matches a manual calculation for a test dataset, including entries on quarter boundaries (31 Mar, 1 Apr, and so on).
- [ ] The app installs to a phone home screen and opens full-screen.
- [ ] Add-entry flow takes under 15 seconds on a mid-range Android phone.

---

## 13. Out of scope for now

Receipt photos, farmer/supplier ledgers, inventory and kilo tracking, copra price log, expense categories, per-heir restricted views, Bisaya translation, push notifications. Keep the design open to adding them later, but don't build them.

---

## 14. Open items to confirm with the owner before coding

1. Real email addresses for the admin (Arky) and the editor (wife).
2. Whether the admin should also be allowed to edit entries (currently: no, wife only).
3. Whether the family's accounting year follows the calendar year (assumed yes).
4. App name confirmation: "LubiLedger" (from the repo name).
