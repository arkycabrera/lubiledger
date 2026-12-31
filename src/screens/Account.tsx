import { useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { Card, ErrorBox, Icon, Loading, Screen } from '../components/ui'
import { t } from '../i18n'
import { formatDay, parseQuarterKey, quarterKey, quarterLabel, quarterOf, quarterRange } from '../lib/dates'
import { compareTimeline, runningBalances, signed } from '../lib/ledger'
import { formatPeso, formatSigned } from '../lib/money'
import type { Entry } from '../lib/types'
import { useMe } from '../state/auth'
import { transferPartner, useLedger } from '../state/ledger'

export default function Account() {
  const { id = '' } = useParams()
  const { canWrite } = useMe()
  const { data, loading, error, refresh, balances, accountById } = useLedger()
  const [params, setParams] = useSearchParams()
  const [showDeleted, setShowDeleted] = useState(false)
  const quarter = params.get('q') ?? ''

  const account = accountById.get(id)
  const all = useMemo(() => (data?.entries ?? []).filter((e) => e.account_id === id), [data, id])
  const running = useMemo(() => runningBalances(data?.entries ?? [], id), [data, id])
  const quarters = useMemo(
    () => [...new Set(all.map((e) => quarterKey(quarterOf(e.entry_date))))].sort().reverse(),
    [all],
  )

  const shown = useMemo(() => {
    const q = parseQuarterKey(quarter)
    const range = q ? quarterRange(q) : null
    return all
      .filter((e) => showDeleted || !e.deleted_at)
      .filter((e) => !range || (e.entry_date >= range.start && e.entry_date <= range.end))
      .sort((a, b) => compareTimeline(b, a))
  }, [all, quarter, showDeleted])

  if (!data) return <Screen title="" back="/">{error ? <ErrorBox message={error} onRetry={refresh} /> : <Loading />}</Screen>
  if (!account) return <Screen title="" back="/"><ErrorBox message={t.account.notFound} /></Screen>

  return (
    <Screen title={account.name} back="/">
      {error && <ErrorBox message={error} onRetry={refresh} />}
      <div className="rounded-2xl bg-white p-5 shadow-sm">
        <p className="text-stone-500">{t.account.balance}</p>
        <p className="text-4xl font-bold tabular-nums">{formatPeso(balances.get(id) ?? 0)}</p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="quarter" className="sr-only">Quarter</label>
        <select id="quarter" value={quarter}
          onChange={(e) => setParams(e.target.value ? { q: e.target.value } : {}, { replace: true })}
          className="min-h-12 flex-1 rounded-xl border-2 border-stone-300 bg-white px-3 text-lg">
          <option value="">{t.account.allTime}</option>
          {quarters.map((k) => <option key={k} value={k}>{quarterLabel(parseQuarterKey(k)!)}</option>)}
        </select>
        <label className="flex min-h-12 items-center gap-2 px-1">
          <input type="checkbox" checked={showDeleted} onChange={(e) => setShowDeleted(e.target.checked)}
            className="h-6 w-6 accent-maroon-700" />
          {t.account.showDeleted}
        </label>
      </div>

      {shown.length === 0 ? (
        <p className="py-8 text-center text-stone-500">{quarter ? t.account.emptyQuarter : t.account.empty}</p>
      ) : (
        <Card className="p-0">
          <ul className="divide-y divide-stone-100">
            {shown.map((e) => <EntryRow key={e.id} entry={e} running={running.get(e.id)} />)}
          </ul>
        </Card>
      )}
      {loading && <p className="text-center text-sm text-stone-400">{t.loading}</p>}

      {canWrite && !account.archived && (
        <Link to={`/add?account=${account.id}`}
          className="fixed bottom-6 left-1/2 z-20 flex h-16 -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-maroon-700 px-8 text-xl font-bold text-white shadow-lg active:bg-maroon-800">
          <Icon name="plus" className="h-7 w-7" />
          {t.account.add}
        </Link>
      )}
    </Screen>
  )
}

function EntryRow({ entry: e, running }: { entry: Entry; running: number | undefined }) {
  const { data, accountById } = useLedger()
  const partner = transferPartner(data?.entries ?? [], e)
  const partnerName = partner ? accountById.get(partner.account_id)?.name ?? '' : ''
  const sub =
    e.kind === 'transfer_out' ? t.account.to(partnerName)
    : e.kind === 'transfer_in' ? t.account.from(partnerName)
    : t.kinds[e.kind]
  const amount = signed(e)
  const inactive = !!e.deleted_at || e.status === 'needs_review'

  return (
    <li>
      <Link to={`/entry/${e.id}`} className={`flex min-h-16 items-center gap-3 px-4 py-3 active:bg-maroon-50 ${e.deleted_at ? 'opacity-60' : ''}`}>
        <div className="min-w-0 flex-1">
          <p className={`line-clamp-2 text-lg leading-snug ${e.deleted_at ? 'line-through' : ''}`}>{e.description}</p>
          <p className="text-sm text-stone-500">
            {formatDay(e.entry_date)} · {sub}
            {e.deleted_at && <span className="ml-1 font-semibold text-red-700">· {t.account.deleted}</span>}
            {e.status === 'needs_review' && <span className="ml-1 font-semibold text-amber-700">· {t.account.needsReview}</span>}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className={`text-lg font-semibold tabular-nums ${inactive ? 'text-stone-400' : amount > 0 ? 'text-green-700' : 'text-stone-900'}`}>
            {formatSigned(amount)}
          </p>
          {running !== undefined && !inactive && (
            <p className="text-sm tabular-nums text-stone-500">{formatPeso(running)}</p>
          )}
        </div>
      </Link>
    </li>
  )
}
