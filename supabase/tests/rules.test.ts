// Database rule tests (BRIEF section 6 and the acceptance checklist).
import { beforeEach, describe, expect, it } from 'vitest'
import { TestDb, USERS, errorOf } from './db'

let db: TestDb
beforeEach(async () => {
  db = await TestDb.create()
})

describe('setup', () => {
  it('seeds two funds and nine heir wallets', async () => {
    const rows = await db.sql<{ type: string; n: number }>(
      'select type, count(*)::int n from accounts group by type order by type',
    )
    expect(rows).toEqual([
      { type: 'fund', n: 2 },
      { type: 'wallet', n: 9 },
    ])
  })

  it('creates a profile with the invited role on first sign-in', async () => {
    const rows = await db.sql('select email, role from profiles order by email')
    expect(rows).toEqual([
      { email: 'admin@example.com', role: 'admin' },
      { email: 'editor@example.com', role: 'editor' },
      { email: 'viewer@example.com', role: 'viewer' },
    ])
  })

  it('refuses an email that was not invited', async () => {
    const msg = await errorOf(db.sql(`insert into auth.users (email) values ('stranger@example.com')`))
    expect(msg).toContain('not been invited')
  })
})

describe('permissions (enforced by the database, not the UI)', () => {
  it('lets a viewer read everything', async () => {
    await db.add('income', 'Mainit', 100, '2027-01-05')
    expect(await db.as('viewer', 'select * from entries')).toHaveLength(1)
    expect(await db.as('viewer', 'select * from accounts')).toHaveLength(11)
    expect(await db.as('viewer', 'select * from account_balances')).toHaveLength(11)
    expect(await db.as('viewer', 'select * from entry_history')).toHaveLength(1)
  })

  it('rejects every kind of write from a viewer', async () => {
    const mainit = await db.accountId('Mainit')
    const id = await db.add('income', 'Mainit', 100, '2027-01-05')
    expect(await errorOf(db.add('income', 'Mainit', 100, '2027-01-05', 'x', 'viewer'))).toContain('not change')
    expect(
      await errorOf(
        db.as('viewer', `insert into entries (client_id, account_id, kind, amount_centavos, description, entry_date, created_by)
                         values (gen_random_uuid(), $1, 'income', 100, 'x', '2027-01-01', $2)`, [mainit, USERS.viewer.id]),
      ),
    ).toContain('permission denied')
    expect(await errorOf(db.as('viewer', 'update entries set amount_centavos = 1'))).toContain('permission denied')
    expect(await errorOf(db.as('viewer', 'delete from entries'))).toContain('permission denied')
    expect(await errorOf(db.as('viewer', 'select delete_entry($1)', [id]))).toContain('not change')
    expect(await errorOf(db.as('viewer', `insert into entry_history (entry_id, action, changed_by) values ($1, 'edit', $2)`, [id, USERS.viewer.id]))).toContain('permission denied')
    expect(await errorOf(db.as('viewer', `insert into accounts (type, name) values ('fund', 'Sneaky')`))).toMatch(/permission denied|row-level security/)
    expect(await errorOf(db.as('viewer', `select add_invite('x@example.com', 'admin')`))).toContain('Only the admin')
    expect(await errorOf(db.as('viewer', `select _insert_entry(gen_random_uuid(), $1, 'income', 100, 'x', '2027-01-01', 'posted', null)`, [mainit]))).toContain('permission denied')
  })

  it('gives anonymous callers nothing', async () => {
    expect(await errorOf(db.as('anon', 'select * from entries'))).toContain('permission denied')
    expect(await errorOf(db.as('anon', `select create_entry(gen_random_uuid(), gen_random_uuid(), 'income', 1, 'x', '2027-01-01')`))).toContain('permission denied')
  })

  it('removes all access when an invite is revoked', async () => {
    await db.as('admin', `select revoke_access('viewer@example.com')`)
    expect(await db.as('viewer', 'select * from accounts')).toHaveLength(0)
  })

  it('lets the editor and (by owner decision) the admin write entries', async () => {
    await db.add('income', 'Mainit', 100, '2027-01-05', 'by editor', 'editor')
    await db.add('income', 'Mainit', 100, '2027-01-05', 'by admin', 'admin')
    expect(await db.balance('Mainit')).toBe(20000)
  })

  it('lets only the admin add accounts, so a third farm needs no code change', async () => {
    await db.as('admin', `insert into accounts (type, name, sort_order) values ('fund', 'Third Farm', 3)`)
    expect(await errorOf(db.as('editor', `insert into accounts (type, name) values ('fund', 'Nope')`))).toMatch(/row-level security/)
    expect(await db.as('viewer', `select * from accounts where name = 'Third Farm'`)).toHaveLength(1)
  })
})

describe('account and kind rules', () => {
  it('rejects income on a wallet and withdrawals on a fund', async () => {
    expect(await errorOf(db.add('income', 'Joel', 100, '2027-01-05'))).toContain('heir wallet')
    expect(await errorOf(db.add('withdrawal', 'Mainit', 100, '2027-01-05'))).toContain('farm fund')
  })

  it('refuses half a transfer through create_entry', async () => {
    expect(await errorOf(db.add('transfer_in', 'Joel', 100, '2027-01-05'))).toContain('Transfer to heir')
  })

  it('requires a description and a positive amount', async () => {
    expect(await errorOf(db.add('income', 'Mainit', 100, '2027-01-05', '   '))).toContain('description')
    expect(await errorOf(db.add('income', 'Mainit', 0, '2027-01-05'))).toContain('more than')
  })
})

describe('no negative balances', () => {
  it('blocks an expense bigger than the balance with an Available message', async () => {
    await db.add('income', 'Mainit', 12400, '2027-01-05')
    expect(await errorOf(db.add('expense', 'Mainit', 12400.01, '2027-01-06'))).toBe(
      'Not enough in Mainit. Available: ₱12,400.00.',
    )
    await db.add('expense', 'Mainit', 12400, '2027-01-06')
    expect(await db.balance('Mainit')).toBe(0)
  })

  it('checks the whole timeline for backdated spending', async () => {
    await db.add('income', 'Mainit', 1000, '2027-01-10')
    await db.add('expense', 'Mainit', 800, '2027-02-01', 'fertilizer')
    // Today's balance is 200; a backdated 500 on 15 Jan would leave -300 on 1 Feb.
    expect(await errorOf(db.add('expense', 'Mainit', 500, '2027-01-15'))).toBe(
      'Not enough in Mainit on 15 Jan 2027. Available: ₱200.00. (Later entries already use the rest.)',
    )
    // Before the income existed there was nothing to spend.
    expect(await errorOf(db.add('expense', 'Mainit', 1, '2027-01-09'))).toContain('Available: ₱0.00')
    await db.add('expense', 'Mainit', 200, '2027-01-15')
    expect(await db.balance('Mainit')).toBe(0)
  })

  it('refuses deleting an old income that later spending depends on, naming the entry', async () => {
    const income = await db.add('income', 'Mainit', 1000, '2027-01-10')
    await db.add('expense', 'Mainit', 800, '2027-02-01', 'fertilizer')
    const msg = await errorOf(db.as('editor', 'select delete_entry($1)', [income]))
    expect(msg).toContain('Mainit would go below zero')
    expect(msg).toContain('1 Feb 2027 "fertilizer"')
    expect(msg).toContain('-₱800.00')
    expect(await db.balance('Mainit')).toBe(20000)
  })

  it('refuses reducing an income below what later entries need', async () => {
    const mainit = await db.accountId('Mainit')
    const income = await db.add('income', 'Mainit', 1000, '2027-01-10', 'copra sale')
    await db.add('expense', 'Mainit', 800, '2027-02-01', 'fertilizer')
    const edit = (pesos: number, date = '2027-01-10') =>
      db.as('editor', 'select edit_entry($1, $2, $3, $4, $5, $6)', [income, mainit, 'income', pesos * 100, 'copra sale', date])
    expect(await errorOf(edit(799))).toContain('"fertilizer"')
    // Moving the income after the expense is also refused.
    expect(await errorOf(edit(1000, '2027-02-02'))).toContain('"fertilizer"')
    await edit(800)
    expect(await db.balance('Mainit')).toBe(0)
  })

  it('blocks a withdrawal bigger than the wallet balance', async () => {
    await db.add('income', 'Compol', 5000, '2027-01-01')
    await db.transfer('Compol', 'Elsie', 300, '2027-01-02')
    expect(await errorOf(db.add('withdrawal', 'Elsie', 300.5, '2027-01-03'))).toBe(
      'Not enough in Elsie. Available: ₱300.00.',
    )
  })

  it('ignores needs-review and deleted entries in balances', async () => {
    const a = await db.add('income', 'Mainit', 100, '2027-01-01')
    await db.add('income', 'Mainit', 50, '2027-01-02')
    await db.as('editor', 'select delete_entry($1)', [a])
    expect(await db.balance('Mainit')).toBe(5000)
  })
})

describe('transfers', () => {
  it('moves money from a fund to a wallet as two inseparable entries', async () => {
    await db.add('income', 'Mainit', 10000, '2027-01-01')
    const g = await db.transfer('Mainit', 'Joel', 2500, '2027-01-05')
    expect(await db.balance('Mainit')).toBe(750000)
    expect(await db.balance('Joel')).toBe(250000)
    const halves = await db.sql('select kind from entries where transfer_group_id = $1 order by kind', [g])
    expect(halves).toEqual([{ kind: 'transfer_in' }, { kind: 'transfer_out' }])
  })

  it('blocks a transfer bigger than the fund', async () => {
    await db.add('income', 'Mainit', 100, '2027-01-01')
    expect(await errorOf(db.transfer('Mainit', 'Joel', 101, '2027-01-05'))).toBe(
      'Not enough in Mainit. Available: ₱100.00.',
    )
    expect(await db.sql('select * from entries where kind like $1', ['transfer%'])).toHaveLength(0)
  })

  it('edits and deletes both halves together', async () => {
    await db.add('income', 'Mainit', 10000, '2027-01-01')
    const g = await db.transfer('Mainit', 'Joel', 2500, '2027-01-05')
    const [mainit, phyllis] = [await db.accountId('Mainit'), await db.accountId('Phyllis')]
    await db.as('editor', 'select edit_transfer($1, $2, $3, $4, $5, $6)', [g, mainit, phyllis, 100000, 'school fees', '2027-01-06'])
    expect(await db.balance('Joel')).toBe(0)
    expect(await db.balance('Phyllis')).toBe(100000)
    expect(await db.balance('Mainit')).toBe(900000)

    const [half] = await db.sql<{ id: string }>(`select id from entries where transfer_group_id = $1 and kind = 'transfer_in'`, [g])
    await db.as('editor', 'select delete_entry($1)', [half.id])
    expect(await db.sql('select * from entries where transfer_group_id = $1 and deleted_at is null', [g])).toHaveLength(0)
    expect(await db.balance('Mainit')).toBe(1000000)

    await db.as('editor', 'select restore_entry($1)', [half.id])
    expect(await db.balance('Phyllis')).toBe(100000)
  })

  it('refuses deleting a transfer the heir already withdrew', async () => {
    await db.add('income', 'Mainit', 1000, '2027-01-01')
    const g = await db.transfer('Mainit', 'Joel', 500, '2027-01-05')
    await db.add('withdrawal', 'Joel', 400, '2027-01-06', 'cash to Joel')
    expect(await errorOf(db.as('editor', 'select delete_transfer($1)', [g]))).toContain('Joel would go below zero')
    expect(await db.balance('Joel')).toBe(10000)
  })

  it('refuses wallet-to-wallet or wallet-to-fund transfers', async () => {
    await db.add('income', 'Mainit', 1000, '2027-01-01')
    await db.transfer('Mainit', 'Joel', 500, '2027-01-05')
    expect(await errorOf(db.transfer('Joel', 'Elsie', 1, '2027-01-06'))).toContain('heir wallet')
    expect(await errorOf(db.transfer('Mainit', 'Compol', 1, '2027-01-06'))).toContain('farm fund')
  })
})

describe('history and soft deletes', () => {
  it('records create, edit, delete and restore with before, after and who', async () => {
    const mainit = await db.accountId('Mainit')
    const id = await db.add('income', 'Mainit', 100, '2027-01-01', 'first')
    await db.as('editor', 'select edit_entry($1, $2, $3, $4, $5, $6)', [id, mainit, 'income', 20000, 'second', '2027-01-01'])
    await db.as('editor', 'select delete_entry($1)', [id])
    await db.as('admin', 'select restore_entry($1)', [id])
    const h = await db.sql<{ action: string; before: { amount_centavos: number } | null; after: { amount_centavos: number }; changed_by: string }>(
      'select action, before, after, changed_by from entry_history where entry_id = $1 order by changed_at', [id])
    expect(h.map((r) => r.action)).toEqual(['create', 'edit', 'delete', 'restore'])
    expect(h[0].before).toBeNull()
    expect(h[1].before?.amount_centavos).toBe(10000)
    expect(h[1].after.amount_centavos).toBe(20000)
    expect(h[2].changed_by).toBe(USERS.editor.id)
    expect(h[3].changed_by).toBe(USERS.admin.id)
  })

  it('never hard-deletes, even for the database owner', async () => {
    await db.add('income', 'Mainit', 100, '2027-01-01')
    expect(await errorOf(db.sql('delete from entries'))).toContain('ever hard-deleted')
    expect(await errorOf(db.sql('delete from entry_history'))).toContain('ever hard-deleted')
    expect(await errorOf(db.sql('update entry_history set action = $1', ['edit']))).toContain("can't be changed")
  })
})

describe('offline sync', () => {
  const item = async (o: Record<string, unknown>) => ({
    client_id: crypto.randomUUID(),
    account_id: await db.accountId('Mainit'),
    entry_date: '2027-01-10',
    description: 'offline',
    ...o,
  })
  const sync = (items: unknown[]) =>
    db.as<{ r: { client_id: string; result: string; message?: string }[] }>('editor', 'select sync_entries($1::jsonb) r', [JSON.stringify(items)]).then((x) => x[0].r)

  it('is idempotent on client_id, so retries never duplicate', async () => {
    const it1 = await item({ kind: 'income', amount_centavos: 5000 })
    expect((await sync([it1]))[0].result).toBe('posted')
    expect((await sync([it1]))[0].result).toBe('duplicate')
    expect(await db.sql('select * from entries')).toHaveLength(1)
    expect(await db.balance('Mainit')).toBe(5000)
  })

  it('flags entries that overdraw on arrival instead of dropping them', async () => {
    await db.add('income', 'Mainit', 100, '2027-01-01')
    const a = await item({ kind: 'expense', amount_centavos: 7000, description: 'phone A' })
    const b = await item({ kind: 'expense', amount_centavos: 7000, description: 'phone B' })
    const res = await sync([a, b])
    expect(res.map((r) => r.result)).toEqual(['posted', 'needs_review'])
    expect(res[1].message).toContain('Available: ₱30.00')
    expect(await db.balance('Mainit')).toBe(3000)

    const [flagged] = await db.sql<{ id: string; review_note: string }>(`select id, review_note from entries where status = 'needs_review'`)
    expect(flagged.review_note).toContain('Not enough in Mainit')
    // Still too much: refused, stays flagged.
    expect(await errorOf(db.as('editor', 'select resolve_entry($1, $2, $3, $4)', [flagged.id, 7000, 'phone B', '2027-01-10']))).toContain('Available: ₱30.00')
    await db.as('editor', 'select resolve_entry($1, $2, $3, $4)', [flagged.id, 3000, 'phone B', '2027-01-10'])
    expect(await db.balance('Mainit')).toBe(0)
    const h = await db.sql<{ action: string }>('select action from entry_history where entry_id = $1 order by changed_at', [flagged.id])
    expect(h.map((r) => r.action)).toEqual(['create', 'resolve'])
  })

  it('flags both halves of an overdrawing offline transfer and allows discarding', async () => {
    const t = await item({ kind: 'transfer', wallet_id: await db.accountId('Joel'), amount_centavos: 100 })
    expect((await sync([t]))[0].result).toBe('needs_review')
    const rows = await db.sql<{ id: string; status: string }>('select id, status from entries')
    expect(rows.map((r) => r.status)).toEqual(['needs_review', 'needs_review'])
    await db.as('editor', 'select delete_entry($1)', [rows[0].id])
    expect(await db.sql('select * from entries where deleted_at is null')).toHaveLength(0)
  })

  it('reports invalid items as errors without blocking the rest', async () => {
    const bad = await item({ kind: 'withdrawal', amount_centavos: 100 }) // withdrawal on a fund
    const good = await item({ kind: 'income', amount_centavos: 100 })
    const res = await sync([bad, good])
    expect(res.map((r) => r.result)).toEqual(['error', 'posted'])
  })

  it('rejects sync from a viewer', async () => {
    const it1 = await item({ kind: 'income', amount_centavos: 100 })
    expect(await errorOf(db.as('viewer', 'select sync_entries($1::jsonb)', [JSON.stringify([it1])]))).toContain('not change')
  })
})

describe('people', () => {
  it('lets the admin invite, change roles and see the list', async () => {
    await db.as('admin', `select add_invite('New.Person@Example.com', 'viewer')`)
    await db.as('admin', `select set_user_role('viewer@example.com', 'editor')`)
    const people = await db.as<{ email: string; role: string; has_signed_in: boolean }>('admin', 'select email, role, has_signed_in from list_people()')
    expect(people).toContainEqual({ email: 'new.person@example.com', role: 'viewer', has_signed_in: false })
    expect(people).toContainEqual({ email: 'viewer@example.com', role: 'editor', has_signed_in: true })
    // The promoted viewer can now write.
    await db.add('income', 'Mainit', 1, '2027-01-01', 'x', 'viewer')
  })

  it('keeps at least one admin and stops the admin removing themself', async () => {
    expect(await errorOf(db.as('admin', `select set_user_role('admin@example.com', 'viewer')`))).toContain('at least one admin')
    expect(await errorOf(db.as('admin', `select revoke_access('admin@example.com')`))).toContain('yourself')
  })

  it('hides the people list from non-admins', async () => {
    expect(await errorOf(db.as('editor', 'select * from list_people()'))).toContain('Only the admin')
    expect(await db.as('editor', 'select * from invites')).toHaveLength(0)
  })
})
