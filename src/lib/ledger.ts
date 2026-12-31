// Balance logic shared by every screen. Mirrors the database rules so the app can
// warn before submitting (and work from cached data offline). The database stays the
// final judge.
import type { Entry, EntryKind } from './types'

export function sign(kind: EntryKind): 1 | -1 {
  return kind === 'income' || kind === 'transfer_in' ? 1 : -1
}

export function signed(e: Pick<Entry, 'kind' | 'amount_centavos'>): number {
  return sign(e.kind) * e.amount_centavos
}

/** Counts toward balances: posted and not deleted. */
export function isCounted(e: Pick<Entry, 'status' | 'deleted_at'>): boolean {
  return e.status === 'posted' && e.deleted_at === null
}

type Ordered = Pick<Entry, 'id' | 'entry_date' | 'created_at'>

/** Timeline order: entry_date, then created_at, then id (same as the database). */
export function compareTimeline(a: Ordered, b: Ordered): number {
  if (a.entry_date !== b.entry_date) return a.entry_date < b.entry_date ? -1 : 1
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

export function balancesByAccount(entries: Entry[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const e of entries) {
    if (!isCounted(e)) continue
    m.set(e.account_id, (m.get(e.account_id) ?? 0) + signed(e))
  }
  return m
}

/** Running balance after each counted entry of one account, keyed by entry id. */
export function runningBalances(entries: Entry[], accountId: string): Map<string, number> {
  const list = entries.filter((e) => e.account_id === accountId && isCounted(e)).sort(compareTimeline)
  const m = new Map<string, number>()
  let bal = 0
  for (const e of list) {
    bal += signed(e)
    m.set(e.id, bal)
  }
  return m
}

/** Balance of an account at the end of a given date (inclusive). */
export function balanceAt(entries: Entry[], accountId: string, date: string): number {
  let bal = 0
  for (const e of entries) {
    if (e.account_id === accountId && isCounted(e) && e.entry_date <= date) bal += signed(e)
  }
  return bal
}

/**
 * The most that can be spent from an account on a date without the balance going
 * below zero on that date or any later date. `excludeIds` leaves out the entry being
 * edited. `createdAt` positions it among same-day entries (new entries go last).
 */
export function availableAt(
  entries: Entry[],
  accountId: string,
  date: string,
  opts: { excludeIds?: string[]; createdAt?: string } = {},
): number {
  const exclude = new Set(opts.excludeIds ?? [])
  const pos: Ordered = { id: '\uffff', entry_date: date, created_at: opts.createdAt ?? '\uffff' }
  const list = entries
    .filter((e) => e.account_id === accountId && isCounted(e) && !exclude.has(e.id))
    .sort(compareTimeline)
  let bal = 0
  let before = 0
  let minAfter = Infinity
  for (const e of list) {
    bal += signed(e)
    if (compareTimeline(e, pos) < 0) before = bal
    else minAfter = Math.min(minAfter, bal)
  }
  return Math.max(0, Math.min(before, minAfter))
}
