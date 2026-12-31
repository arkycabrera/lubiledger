import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { friendlyError } from '../lib/api'
import { api, type LedgerData } from '../lib/backend'
import { balancesByAccount } from '../lib/ledger'
import type { Account, Entry, Profile } from '../lib/types'

interface LedgerContextValue {
  data: LedgerData | null
  loading: boolean
  error: string | null
  lastSynced: Date | null
  refresh: () => Promise<void>
  // Handy lookups derived from data
  balances: Map<string, number>
  accountById: Map<string, Account>
  profileById: Map<string, Profile>
  entryById: Map<string, Entry>
  needsReview: Entry[]
}

const LedgerContext = createContext<LedgerContextValue | null>(null)

export function LedgerProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<LedgerData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [lastSynced, setLastSynced] = useState<Date | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      setData(await api.fetchLedger())
      setLastSynced(new Date())
      setError(null)
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const derived = useMemo(() => {
    const entries = data?.entries ?? []
    return {
      balances: balancesByAccount(entries),
      accountById: new Map((data?.accounts ?? []).map((a) => [a.id, a])),
      profileById: new Map((data?.profiles ?? []).map((p) => [p.id, p])),
      entryById: new Map(entries.map((e) => [e.id, e])),
      // One row per flagged item: for transfers, the fund side represents both halves.
      needsReview: entries.filter(
        (e) => e.status === 'needs_review' && !e.deleted_at && e.kind !== 'transfer_in',
      ),
    }
  }, [data])

  return (
    <LedgerContext.Provider value={{ data, loading, error, lastSynced, refresh, ...derived }}>
      {children}
    </LedgerContext.Provider>
  )
}

export function useLedger(): LedgerContextValue {
  const ctx = useContext(LedgerContext)
  if (!ctx) throw new Error('useLedger outside LedgerProvider')
  return ctx
}

/** For a transfer half, the entry on the other side. */
export function transferPartner(entries: Entry[], e: Entry): Entry | undefined {
  if (!e.transfer_group_id) return undefined
  return entries.find((x) => x.transfer_group_id === e.transfer_group_id && x.id !== e.id)
}

export function personName(profileById: Map<string, Profile>, id: string | null): string {
  if (!id) return '—'
  const p = profileById.get(id)
  return p?.display_name || p?.email || 'Unknown'
}
