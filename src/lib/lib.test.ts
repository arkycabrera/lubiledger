import { describe, expect, it } from 'vitest'
import { formatDay, previousQuarter, quarterOf, quarterRange, todayManila } from './dates'
import { availableAt, balanceAt, balancesByAccount, runningBalances } from './ledger'
import { centavosToInput, formatPeso, formatSigned, parsePeso } from './money'
import type { Entry } from './types'

describe('money', () => {
  it('formats pesos with separators and two decimals', () => {
    expect(formatPeso(1240000)).toBe('₱12,400.00')
    expect(formatPeso(5)).toBe('₱0.05')
    expect(formatPeso(-80000)).toBe('-₱800.00')
    expect(formatSigned(100)).toBe('+₱1.00')
    expect(formatSigned(-100)).toBe('-₱1.00')
  })

  it('parses typed amounts into exact centavos', () => {
    expect(parsePeso('12,400.5')).toBe(1240050)
    expect(parsePeso('₱ 300')).toBe(30000)
    expect(parsePeso('0.1')).toBe(10)
    expect(parsePeso('19.99')).toBe(1999)
    expect(parsePeso('1.005')).toBeNull()
    expect(parsePeso('0')).toBeNull()
    expect(parsePeso('-5')).toBeNull()
    expect(parsePeso('abc')).toBeNull()
    expect(centavosToInput(1240050)).toBe('12400.50')
  })
})

describe('dates', () => {
  it('uses the Manila calendar day, not UTC', () => {
    // 31 Mar 2027 17:30 UTC is already 1 Apr in Manila (UTC+8).
    expect(todayManila(new Date('2027-03-31T17:30:00Z'))).toBe('2027-04-01')
    expect(todayManila(new Date('2027-03-31T15:59:00Z'))).toBe('2027-03-31')
  })

  it('formats and groups dates into calendar quarters', () => {
    expect(formatDay('2027-03-12')).toBe('12 Mar 2027')
    expect(quarterOf('2027-03-31')).toEqual({ year: 2027, q: 1 })
    expect(quarterOf('2027-04-01')).toEqual({ year: 2027, q: 2 })
    expect(quarterOf('2027-12-31')).toEqual({ year: 2027, q: 4 })
    expect(quarterRange({ year: 2027, q: 2 })).toEqual({ start: '2027-04-01', end: '2027-06-30' })
    expect(quarterRange({ year: 2027, q: 4 })).toEqual({ start: '2027-10-01', end: '2027-12-31' })
    expect(previousQuarter({ year: 2027, q: 1 })).toEqual({ year: 2026, q: 4 })
  })
})

let n = 0
function entry(o: Partial<Entry>): Entry {
  n++
  return {
    id: `e${String(n).padStart(3, '0')}`,
    client_id: `c${n}`,
    account_id: 'mainit',
    kind: 'income',
    amount_centavos: 100,
    description: 'x',
    entry_date: '2027-01-01',
    transfer_group_id: null,
    status: 'posted',
    review_note: null,
    created_by: 'u',
    created_at: `2027-01-01T00:00:${String(n % 60).padStart(2, '0')}.000000+00:00`,
    deleted_at: null,
    deleted_by: null,
    ...o,
  }
}

describe('balances', () => {
  const income = entry({ amount_centavos: 100000, entry_date: '2027-01-10' })
  const expense = entry({ kind: 'expense', amount_centavos: 80000, entry_date: '2027-02-01' })
  const deleted = entry({ amount_centavos: 5000, deleted_at: '2027-02-02T00:00:00Z' })
  const flagged = entry({ kind: 'expense', amount_centavos: 5000, status: 'needs_review' })
  const toJoel = entry({ kind: 'transfer_in', account_id: 'joel', amount_centavos: 3000 })
  const all = [expense, income, deleted, flagged, toJoel]

  it('sums only posted, not-deleted entries', () => {
    const b = balancesByAccount(all)
    expect(b.get('mainit')).toBe(20000)
    expect(b.get('joel')).toBe(3000)
  })

  it('computes running balances in timeline order', () => {
    const r = runningBalances(all, 'mainit')
    expect(r.get(income.id)).toBe(100000)
    expect(r.get(expense.id)).toBe(20000)
    expect(r.has(deleted.id)).toBe(false)
    expect(balanceAt(all, 'mainit', '2027-01-31')).toBe(100000)
  })

  it('limits backdated spending by later entries, like the database', () => {
    expect(availableAt(all, 'mainit', '2027-03-01')).toBe(20000)
    expect(availableAt(all, 'mainit', '2027-01-15')).toBe(20000)
    expect(availableAt(all, 'mainit', '2027-01-09')).toBe(0)
    // Editing the expense itself: it's excluded, so up to the full income is free.
    expect(availableAt(all, 'mainit', '2027-02-01', { excludeIds: [expense.id], createdAt: expense.created_at })).toBe(100000)
  })
})
