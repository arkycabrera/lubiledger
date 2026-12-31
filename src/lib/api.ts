// The real backend: every call to Supabase goes through here. Writes are RPCs only: the database
// checks permissions, keeps transfers paired, blocks negative balances and writes history.
import { t } from '../i18n'
import { supabase } from './supabase'
import type { Backend, LedgerData, NewEntry } from './backend'
import type { Account, Entry, HistoryRow, Person, Profile, Role } from './types'

/** Turns a Supabase/Postgres/network error into a sentence for people. */
export function friendlyError(err: unknown): string {
  if (!navigator.onLine) return t.networkError
  const msg = (err as { message?: string } | null)?.message ?? ''
  if (/failed to fetch|network|load failed/i.test(msg)) return t.networkError
  if (/signups not allowed|not been invited|user not found/i.test(msg)) return t.login.notInvited
  if (/rate limit|too many/i.test(msg)) return t.login.tooMany
  return msg || t.genericError
}

async function check<T>(p: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  const { data, error } = await p
  if (error) throw new Error(friendlyError(error))
  return data
}

const PAGE = 1000

async function selectAll<T>(table: string, order: string): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE) {
    const page = await check(
      supabase.from(table).select('*').order(order).order('id').range(from, from + PAGE - 1),
    )
    rows.push(...(page as T[]))
    if ((page as T[]).length < PAGE) return rows
  }
}

async function fetchLedger(): Promise<LedgerData> {
  const [accounts, entries, profiles] = await Promise.all([
    selectAll<Account>('accounts', 'sort_order'),
    selectAll<Entry>('entries', 'entry_date'),
    selectAll<Profile>('profiles', 'email'),
  ])
  // bigint arrives as number from PostgREST for values this size; make sure.
  for (const e of entries) e.amount_centavos = Number(e.amount_centavos)
  return { accounts, entries, profiles }
}

async function fetchHistory(entryIds: string[]): Promise<HistoryRow[]> {
  return check(
    supabase.from('entry_history').select('*').in('entry_id', entryIds).order('changed_at', { ascending: false }),
  ) as Promise<HistoryRow[]>
}

async function fetchMyRole(): Promise<Role | null> {
  return (await check(supabase.rpc('app_role'))) as Role | null
}

async function createEntry(n: NewEntry): Promise<void> {
  if (n.kind === 'transfer') {
    await check(
      supabase.rpc('create_transfer', {
        p_client_id: n.client_id,
        p_fund_id: n.account_id,
        p_wallet_id: n.wallet_id,
        p_amount_centavos: n.amount_centavos,
        p_description: n.description,
        p_entry_date: n.entry_date,
      }),
    )
  } else {
    await check(
      supabase.rpc('create_entry', {
        p_client_id: n.client_id,
        p_account_id: n.account_id,
        p_kind: n.kind,
        p_amount_centavos: n.amount_centavos,
        p_description: n.description,
        p_entry_date: n.entry_date,
      }),
    )
  }
}

async function editEntry(id: string, n: Omit<NewEntry, 'client_id'>, transferGroupId: string | null) {
  if (transferGroupId) {
    await check(
      supabase.rpc('edit_transfer', {
        p_transfer_group_id: transferGroupId,
        p_fund_id: n.account_id,
        p_wallet_id: n.wallet_id,
        p_amount_centavos: n.amount_centavos,
        p_description: n.description,
        p_entry_date: n.entry_date,
      }),
    )
  } else {
    await check(
      supabase.rpc('edit_entry', {
        p_id: id,
        p_account_id: n.account_id,
        p_kind: n.kind,
        p_amount_centavos: n.amount_centavos,
        p_description: n.description,
        p_entry_date: n.entry_date,
      }),
    )
  }
}

const deleteEntry = (id: string) => check(supabase.rpc('delete_entry', { p_id: id }))
const restoreEntry = (id: string) => check(supabase.rpc('restore_entry', { p_id: id }))
const resolveEntry = (id: string, amount: number, description: string, date: string) =>
  check(
    supabase.rpc('resolve_entry', {
      p_id: id,
      p_amount_centavos: amount,
      p_description: description,
      p_entry_date: date,
    }),
  )

const setDisplayName = (name: string) => check(supabase.rpc('set_display_name', { p_display_name: name }))
const listPeople = () => check(supabase.rpc('list_people')) as Promise<Person[]>
const setUserRole = (email: string, role: Role) =>
  check(supabase.rpc('set_user_role', { p_email: email, p_role: role }))
const revokeAccess = (email: string) => check(supabase.rpc('revoke_access', { p_email: email }))

async function invitePerson(email: string, role: Role): Promise<{ existing: boolean }> {
  const { data, error } = await supabase.functions.invoke('invite-user', {
    body: { email, role, redirectTo: window.location.origin },
  })
  if (error) {
    // The function returns { error } with a readable message; dig it out if present.
    const ctx = (error as { context?: Response }).context
    const body = ctx && typeof ctx.json === 'function' ? await ctx.json().catch(() => null) : null
    throw new Error(friendlyError(body?.error ? { message: body.error } : error))
  }
  return { existing: Boolean(data?.existing) }
}

async function sendLoginLink(email: string): Promise<void> {
  await check(
    supabase.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false, emailRedirectTo: window.location.origin },
    }),
  )
}

async function verifyLoginCode(email: string, token: string): Promise<void> {
  await check(supabase.auth.verifyOtp({ email, token, type: 'email' }))
}

export const realBackend: Backend = {
  demo: false,
  async getUser() {
    const { data } = await supabase.auth.getSession()
    const u = data.session?.user
    return u ? { id: u.id, email: u.email ?? '' } : null
  },
  onAuthChange(cb) {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const u = session?.user
      cb(u ? { id: u.id, email: u.email ?? '' } : null)
    })
    return () => data.subscription.unsubscribe()
  },
  async signOut() {
    await supabase.auth.signOut()
  },
  sendLoginLink,
  verifyLoginCode,
  fetchMyRole,
  fetchLedger,
  fetchHistory,
  createEntry,
  editEntry,
  deleteEntry: async (id) => void (await deleteEntry(id)),
  restoreEntry: async (id) => void (await restoreEntry(id)),
  resolveEntry: async (id, a, d, dt) => void (await resolveEntry(id, a, d, dt)),
  setDisplayName: async (n) => void (await setDisplayName(n)),
  listPeople,
  setUserRole: async (e, r) => void (await setUserRole(e, r)),
  revokeAccess: async (e) => void (await revokeAccess(e)),
  invitePerson,
}
