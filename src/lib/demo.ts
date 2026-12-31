// Demo backend: sample data kept in this browser's storage, following the same rules
// as the database (roles, account/kind rules, no negative balance at any point,
// paired transfers, soft deletes, history). Used only when Supabase isn't configured.
import type { AuthUser, Backend, LedgerData, NewEntry } from './backend'
import { formatDay } from './dates'
import { availableAt, compareTimeline, isCounted, sign } from './ledger'
import { formatPeso } from './money'
import type { Account, Entry, HistoryRow, Person, Profile, Role } from './types'

const KEY = 'lubiledger-demo-v1'
const USER_KEY = 'lubiledger-demo-user'

interface State {
  accounts: Account[]
  entries: Entry[]
  profiles: Profile[]
  invites: { email: string; role: Role; created_at: string }[]
  history: HistoryRow[]
}

export const DEMO_EMAILS = ['admin@demo', 'editor@demo', 'viewer@demo']

const uuid = () => crypto.randomUUID()
const now = () => new Date().toISOString()

function seed(): State {
  const names: [Account['type'], string][] = [
    ['fund', 'Mainit'], ['fund', 'Compol'],
    ...['Crisologo', 'Jacobo', 'Phyllis', 'Joel', 'Baldwin', 'Irmore', 'Babylane', 'Elsie', 'Alexis']
      .map((n) => ['wallet', n] as [Account['type'], string]),
  ]
  const accounts: Account[] = names.map(([type, name], i) => ({
    id: `acc-${name.toLowerCase()}`, type, name, sort_order: type === 'fund' ? i + 1 : 100 + i, archived: false,
  }))
  const profiles: Profile[] = [
    { id: 'u-admin', email: 'admin@demo', display_name: 'Arky', role: 'admin' },
    { id: 'u-editor', email: 'editor@demo', display_name: 'Editor', role: 'editor' },
    { id: 'u-viewer', email: 'viewer@demo', display_name: 'Heir (viewer)', role: 'viewer' },
  ]
  const state: State = {
    accounts, profiles, entries: [], history: [],
    invites: profiles.map((p) => ({ email: p.email, role: p.role, created_at: '2026-07-01T00:00:00Z' })),
  }
  const id = (n: string) => `acc-${n.toLowerCase()}`
  let tick = 0
  const add = (kind: Entry['kind'], acc: string, pesos: number, date: string, description: string, group: string | null = null) => {
    tick++
    const e: Entry = {
      id: uuid(), client_id: uuid(), account_id: id(acc), kind, amount_centavos: pesos * 100, description,
      entry_date: date, transfer_group_id: group, status: 'posted', review_note: null, created_by: 'u-editor',
      created_at: `${date}T0${tick % 10}:00:00.000Z`, deleted_at: null, deleted_by: null,
    }
    state.entries.push(e)
    state.history.push({ id: uuid(), entry_id: e.id, action: 'create', before: null, after: e, changed_by: 'u-editor', changed_at: e.created_at })
  }
  const transfer = (fund: string, heir: string, pesos: number, date: string, d: string) => {
    const g = uuid()
    add('transfer_out', fund, pesos, date, d, g)
    add('transfer_in', heir, pesos, date, d, g)
  }
  add('income', 'Mainit', 48000, '2026-07-15', 'Copra sale, 1,200 kg')
  add('income', 'Compol', 36500, '2026-07-22', 'Copra sale, 900 kg')
  add('expense', 'Mainit', 6500, '2026-08-03', 'Labor: harvest and drying')
  add('expense', 'Compol', 4200, '2026-08-10', 'Fertilizer')
  transfer('Mainit', 'Joel', 5000, '2026-09-30', 'Q3 share')
  transfer('Mainit', 'Elsie', 5000, '2026-09-30', 'Q3 share')
  add('income', 'Mainit', 52000, '2026-10-12', 'Copra sale, 1,300 kg')
  add('income', 'Compol', 41000, '2026-11-05', 'Copra sale, 1,000 kg')
  add('expense', 'Mainit', 7200, '2026-11-20', 'Labor: harvest and drying')
  add('withdrawal', 'Joel', 3000, '2026-12-01', 'Cash handed to Joel')
  transfer('Compol', 'Phyllis', 8000, '2026-12-15', 'School fees')
  return state
}

function load(): State {
  const raw = localStorage.getItem(KEY)
  if (raw) return JSON.parse(raw) as State
  const s = seed()
  save(s)
  return s
}
function save(s: State) {
  localStorage.setItem(KEY, JSON.stringify(s))
}

const listeners = new Set<(u: AuthUser | null) => void>()
function currentProfile(s: State): Profile | null {
  const uid = localStorage.getItem(USER_KEY)
  return s.profiles.find((p) => p.id === uid) ?? null
}
function role(s: State): Role | null {
  const p = currentProfile(s)
  return p && s.invites.some((i) => i.email === p.email) ? p.role : null
}
function assertWrite(s: State) {
  const r = role(s)
  if (r !== 'admin' && r !== 'editor') throw new Error('You can view the ledger but not change it.')
}
function assertAdmin(s: State) {
  if (role(s) !== 'admin') throw new Error('Only the admin can manage people and accounts.')
}
const delay = () => new Promise((r) => setTimeout(r, 150))

/** Same checks as the database's entry triggers. Throws with the same messages. */
function checkEntry(s: State, e: Entry) {
  const a = s.accounts.find((x) => x.id === e.account_id)
  if (!a) throw new Error("That account doesn't exist.")
  if (a.type === 'fund' && !['income', 'expense', 'transfer_out'].includes(e.kind))
    throw new Error(`${a.name} is a farm fund. It can only have income, expenses and transfers to heirs.`)
  if (a.type === 'wallet' && !['transfer_in', 'withdrawal'].includes(e.kind))
    throw new Error(`${a.name} is an heir wallet. It can only receive transfers and have withdrawals.`)
  if (!(e.amount_centavos > 0)) throw new Error('Amount must be more than ₱0.00.')
  if (!e.description.trim()) throw new Error('Please add a description.')
}

function checkTimeline(s: State, accountId: string, changed: Entry) {
  const list = s.entries.filter((e) => e.account_id === accountId && isCounted(e)).sort(compareTimeline)
  let bal = 0
  const bad = list.find((e) => (bal += sign(e.kind) * e.amount_centavos) < 0)
  if (!bad) return
  const name = s.accounts.find((a) => a.id === accountId)!.name
  if (changed.account_id === accountId && isCounted(changed) && sign(changed.kind) < 0) {
    const avail = availableAt(s.entries, accountId, changed.entry_date, { excludeIds: [changed.id], createdAt: changed.created_at })
    throw new Error(`Not enough in ${name}. Available: ${formatPeso(avail)}.`)
  }
  throw new Error(
    `Can't do this: ${name} would go below zero at the later entry on ${formatDay(bad.entry_date)} "${bad.description}" (${formatPeso(sign(bad.kind) * bad.amount_centavos)}). The balance there would be ${formatPeso(bal)}.`,
  )
}

/** Applies changes to a copy, checks every rule, then commits with history rows. */
function mutate(changes: { before: Entry | null; after: Entry }[]) {
  const s = load()
  const uid = currentProfile(s)!.id
  for (const { before, after } of changes) {
    checkEntry(s, after)
    const i = s.entries.findIndex((e) => e.id === after.id)
    if (i >= 0) s.entries[i] = after
    else s.entries.push(after)
    checkTimeline(s, after.account_id, after)
    if (before && before.account_id !== after.account_id) checkTimeline(s, before.account_id, after)
    const action: HistoryRow['action'] = !before ? 'create'
      : !before.deleted_at && after.deleted_at ? 'delete'
      : before.deleted_at && !after.deleted_at ? 'restore'
      : before.status === 'needs_review' && after.status === 'posted' ? 'resolve'
      : 'edit'
    s.history.push({ id: uuid(), entry_id: after.id, action, before, after, changed_by: uid, changed_at: now() })
  }
  save(s)
}

/** Sort so entries of the given kind come first (which transfer side is checked first). */
const kindFirst = (kind: Entry['kind']) => (a: Entry, b: Entry) => (a.kind === kind ? 0 : 1) - (b.kind === kind ? 0 : 1)

function group(s: State, id: string): Entry[] {
  const e = s.entries.find((x) => x.id === id)
  if (!e) throw new Error('Entry not found.')
  return e.transfer_group_id ? s.entries.filter((x) => x.transfer_group_id === e.transfer_group_id) : [e]
}

export const demoBackend: Backend = {
  demo: true,
  async getUser() {
    const p = currentProfile(load())
    return p ? { id: p.id, email: p.email } : null
  },
  onAuthChange(cb) {
    listeners.add(cb)
    return () => listeners.delete(cb)
  },
  async signOut() {
    localStorage.removeItem(USER_KEY)
    listeners.forEach((l) => l(null))
  },
  async sendLoginLink(email) {
    await delay()
    const s = load()
    const p = s.profiles.find((x) => x.email === email.trim().toLowerCase())
    if (!p || !s.invites.some((i) => i.email === p.email)) throw new Error('This email has not been invited. Ask Arky to invite you.')
    localStorage.setItem(USER_KEY, p.id)
    listeners.forEach((l) => l({ id: p.id, email: p.email }))
  },
  async verifyLoginCode() {
    throw new Error('Codes are not used in demo mode.')
  },
  async fetchMyRole() {
    return role(load())
  },
  async fetchLedger(): Promise<LedgerData> {
    await delay()
    const s = load()
    return { accounts: s.accounts, entries: s.entries, profiles: s.profiles }
  },
  async fetchHistory(ids) {
    const s = load()
    return s.history.filter((h) => ids.includes(h.entry_id)).sort((a, b) => (a.changed_at < b.changed_at ? 1 : -1))
  },
  async createEntry(n: NewEntry) {
    await delay()
    const s = load()
    assertWrite(s)
    if (s.entries.some((e) => e.client_id === n.client_id)) return
    const base = {
      amount_centavos: n.amount_centavos, description: n.description.trim(), entry_date: n.entry_date,
      status: 'posted' as const, review_note: null, created_by: currentProfile(s)!.id, created_at: now(),
      deleted_at: null, deleted_by: null,
    }
    if (n.kind === 'transfer') {
      const g = uuid()
      mutate([
        { before: null, after: { ...base, id: uuid(), client_id: n.client_id, account_id: n.account_id, kind: 'transfer_out', transfer_group_id: g } },
        { before: null, after: { ...base, id: uuid(), client_id: uuid(), account_id: n.wallet_id!, kind: 'transfer_in', transfer_group_id: g } },
      ])
    } else {
      mutate([{ before: null, after: { ...base, id: uuid(), client_id: n.client_id, account_id: n.account_id, kind: n.kind, transfer_group_id: null } }])
    }
  },
  async editEntry(id, n) {
    await delay()
    const s = load()
    assertWrite(s)
    mutate(group(s, id).sort(kindFirst('transfer_out')).map((e) => ({
      before: e,
      after: {
        ...e,
        account_id: e.kind === 'transfer_in' ? n.wallet_id! : n.account_id,
        kind: e.transfer_group_id ? e.kind : (n.kind as Entry['kind']),
        amount_centavos: n.amount_centavos, description: n.description.trim(), entry_date: n.entry_date,
      },
    })))
  },
  async deleteEntry(id) {
    await delay()
    const s = load()
    assertWrite(s)
    const uid = currentProfile(s)!.id
    mutate(group(s, id).sort(kindFirst('transfer_in'))
      .map((e) => ({ before: e, after: { ...e, deleted_at: now(), deleted_by: uid } })))
  },
  async restoreEntry(id) {
    await delay()
    const s = load()
    assertWrite(s)
    mutate(group(s, id).sort(kindFirst('transfer_out'))
      .map((e) => ({ before: e, after: { ...e, deleted_at: null, deleted_by: null } })))
  },
  async resolveEntry(id, amount, description, date) {
    await delay()
    const s = load()
    assertWrite(s)
    mutate(group(s, id).sort(kindFirst('transfer_out')).map((e) => ({
      before: e,
      after: { ...e, amount_centavos: amount, description: description.trim(), entry_date: date, status: 'posted', review_note: null },
    })))
  },
  async setDisplayName(name) {
    const s = load()
    const p = currentProfile(s)
    if (p) p.display_name = name.trim() || null
    save(s)
  },
  async listPeople(): Promise<Person[]> {
    const s = load()
    assertAdmin(s)
    const order = { admin: 0, editor: 1, viewer: 2 }
    return s.invites
      .map((i) => {
        const p = s.profiles.find((x) => x.email === i.email)
        return { email: i.email, role: i.role, display_name: p?.display_name ?? null, user_id: p?.id ?? null, has_signed_in: !!p, invited_at: i.created_at }
      })
      .sort((a, b) => order[a.role] - order[b.role] || a.email.localeCompare(b.email))
  },
  async setUserRole(email, r) {
    await delay()
    const s = load()
    assertAdmin(s)
    if (r !== 'admin' && s.invites.find((i) => i.email === email)?.role === 'admin' && s.invites.filter((i) => i.role === 'admin').length === 1)
      throw new Error('There must always be at least one admin.')
    s.invites.forEach((i) => i.email === email && (i.role = r))
    s.profiles.forEach((p) => p.email === email && (p.role = r))
    save(s)
  },
  async revokeAccess(email) {
    await delay()
    const s = load()
    assertAdmin(s)
    if (currentProfile(s)?.email === email) throw new Error("You can't remove yourself.")
    s.invites = s.invites.filter((i) => i.email !== email)
    save(s)
  },
  async invitePerson(email, r) {
    await delay()
    const s = load()
    assertAdmin(s)
    const e = email.trim().toLowerCase()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new Error("That doesn't look like an email address.")
    const existing = s.profiles.some((p) => p.email === e)
    s.invites = s.invites.filter((i) => i.email !== e).concat({ email: e, role: r, created_at: now() })
    s.profiles.forEach((p) => p.email === e && (p.role = r))
    save(s)
    return { existing }
  },
}

/** Demo only: wipe changes and start again from the sample data. */
export function resetDemo() {
  localStorage.removeItem(KEY)
}
