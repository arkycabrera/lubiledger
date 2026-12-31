import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Button, Card, ErrorBox, Loading, Screen, SectionTitle } from '../components/ui'
import { t } from '../i18n'
import { friendlyError } from '../lib/api'
import { api } from '../lib/backend'
import { formatDay, formatTimestamp } from '../lib/dates'
import { signed } from '../lib/ledger'
import { formatPeso, formatSigned } from '../lib/money'
import type { Account, Entry, HistoryRow } from '../lib/types'
import { useMe } from '../state/auth'
import { personName, transferPartner, useLedger } from '../state/ledger'

export default function EntryDetail() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { canWrite } = useMe()
  const { data, entryById, accountById, profileById, refresh } = useLedger()
  const [history, setHistory] = useState<HistoryRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const entry = entryById.get(id)
  const partner = entry ? transferPartner(data?.entries ?? [], entry) : undefined

  useEffect(() => {
    if (!entry) return
    let alive = true
    api.fetchHistory([entry.id])
      .then((h) => alive && setHistory(h))
      .catch((e) => alive && setError(friendlyError(e)))
    return () => {
      alive = false
    }
    // Reload history whenever the entry itself changes.
  }, [entry])

  if (!data) return <Screen title={t.entry.title} back><Loading /></Screen>
  if (!entry) return <Screen title={t.entry.title} back><ErrorBox message={t.entry.notFound} /></Screen>

  const account = accountById.get(entry.account_id)
  const isTransfer = !!entry.transfer_group_id

  async function run(action: () => Promise<void>, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return
    if (!navigator.onLine) return setError(t.entry.needsOnline)
    setBusy(true)
    setError(null)
    try {
      await action()
      await refresh()
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  const rows: [string, React.ReactNode][] = [
    [t.entry.kind, t.kinds[entry.kind]],
    [t.entry.account, account ? <Link className="font-semibold text-maroon-700 underline" to={`/account/${account.id}`}>{account.name}</Link> : '—'],
    [t.entry.amount, <span className="tabular-nums">{formatSigned(signed(entry))}</span>],
    [t.entry.date, formatDay(entry.entry_date)],
    [t.entry.description, entry.description],
  ]
  if (partner) {
    const pa = accountById.get(partner.account_id)
    rows.push([t.entry.transferPair, <Link className="font-semibold text-maroon-700 underline" to={`/entry/${partner.id}`}>{pa?.name}</Link>])
  }
  rows.push([t.entry.createdBy, `${personName(profileById, entry.created_by)} · ${formatTimestamp(entry.created_at)}`])
  if (entry.deleted_at) rows.push([t.entry.status, <span className="font-semibold text-red-700">{t.account.deleted}</span>])
  if (entry.status === 'needs_review') {
    rows.push([t.entry.status, <span className="font-semibold text-amber-700">{t.account.needsReview}</span>])
    if (entry.review_note) rows.push([t.entry.reviewNote, entry.review_note])
  }

  return (
    <Screen title={t.entry.title} back>
      {error && <ErrorBox message={error} />}
      <Card className="p-0">
        <dl className="divide-y divide-stone-100">
          {rows.map(([k, v], i) => (
            <div key={i} className="flex gap-3 px-4 py-3">
              <dt className="w-28 shrink-0 text-stone-500">{k}</dt>
              <dd className="min-w-0 flex-1 break-words">{v}</dd>
            </div>
          ))}
        </dl>
      </Card>

      {canWrite && (
        <div className="flex flex-col gap-3">
          {entry.deleted_at ? (
            <Button variant="secondary" disabled={busy} onClick={() => run(() => api.restoreEntry(entry.id))}>
              {t.entry.restore}
            </Button>
          ) : entry.status === 'needs_review' ? (
            <Button onClick={() => navigate('/review')}>{t.review.title}</Button>
          ) : (
            <>
              <Button onClick={() => navigate(`/entry/${entry.id}/edit`)} disabled={busy}>{t.entry.edit}</Button>
              <Button variant="danger" disabled={busy}
                onClick={() => run(() => api.deleteEntry(entry.id), isTransfer ? t.entry.confirmDeleteTransfer : t.entry.confirmDelete)}>
                {t.entry.delete}
              </Button>
            </>
          )}
        </div>
      )}

      <SectionTitle>{t.entry.history}</SectionTitle>
      {!history ? <Loading /> : history.length === 0 ? (
        <p className="text-stone-500">{t.entry.noHistory}</p>
      ) : (
        <ol className="flex flex-col gap-2">
          {history.map((h) => <HistoryItem key={h.id} h={h} />)}
        </ol>
      )}
    </Screen>
  )
}

function HistoryItem({ h }: { h: HistoryRow }) {
  const { profileById, accountById } = useLedger()
  const changes = h.action === 'edit' || h.action === 'resolve' ? diff(h.before, h.after, accountById) : []
  return (
    <li>
      <Card className="py-3">
        <p className="font-semibold">{t.entry.actions[h.action]}</p>
        <p className="text-sm text-stone-500">{t.entry.by(personName(profileById, h.changed_by), formatTimestamp(h.changed_at))}</p>
        {changes.length > 0 && (
          <ul className="mt-2 flex flex-col gap-1 text-stone-700">
            {changes.map((c) => <li key={c}>{c}</li>)}
          </ul>
        )}
      </Card>
    </li>
  )
}

/** Human-readable list of what changed between two versions of an entry. */
function diff(before: Partial<Entry> | null, after: Partial<Entry> | null, accounts: Map<string, Account>): string[] {
  if (!before || !after) return []
  const out: string[] = []
  const show = (field: string, a: string, b: string) => a !== b && out.push(t.entry.changed(field, a, b))
  show(t.entry.amount, formatPeso(Number(before.amount_centavos)), formatPeso(Number(after.amount_centavos)))
  show(t.entry.date, formatDay(before.entry_date!), formatDay(after.entry_date!))
  show(t.entry.description, before.description ?? '', after.description ?? '')
  show(t.entry.account, accounts.get(before.account_id!)?.name ?? '', accounts.get(after.account_id!)?.name ?? '')
  show(t.entry.kind, t.kinds[before.kind!], t.kinds[after.kind!])
  return out
}
