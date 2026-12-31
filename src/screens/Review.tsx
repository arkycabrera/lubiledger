// Entries that arrived from offline but would overdraw. They don't count toward
// balances until the editor fixes the amount or date, or discards them.
import { useState } from 'react'
import { Button, Card, ErrorBox, Field, Screen, inputClass } from '../components/ui'
import { t } from '../i18n'
import { friendlyError } from '../lib/api'
import { api } from '../lib/backend'
import { formatDay } from '../lib/dates'
import { availableAt } from '../lib/ledger'
import { centavosToInput, formatPeso, parsePeso } from '../lib/money'
import type { Entry } from '../lib/types'
import { useMe } from '../state/auth'
import { transferPartner, useLedger } from '../state/ledger'

export default function Review() {
  const { needsReview } = useLedger()
  return (
    <Screen title={t.review.title} back="/">
      <p className="text-stone-700">{t.review.intro}</p>
      {needsReview.length === 0 ? (
        <p className="py-8 text-center text-stone-500">{t.review.empty}</p>
      ) : (
        needsReview.map((e) => <ReviewCard key={e.id} entry={e} />)
      )}
    </Screen>
  )
}

function ReviewCard({ entry }: { entry: Entry }) {
  const { canWrite } = useMe()
  const { data, accountById, refresh } = useLedger()
  const [amountText, setAmountText] = useState(centavosToInput(entry.amount_centavos))
  const [date, setDate] = useState(entry.entry_date)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const partner = transferPartner(data?.entries ?? [], entry)
  const account = accountById.get(entry.account_id)
  const title = partner ? `${account?.name} → ${accountById.get(partner.account_id)?.name}` : account?.name
  const available = availableAt(data?.entries ?? [], entry.account_id, date)
  const amount = parsePeso(amountText)

  async function run(action: () => Promise<void>, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return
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

  return (
    <Card className="flex flex-col gap-3">
      <div>
        <p className="text-lg font-semibold">{title} · {t.kinds[entry.kind]}</p>
        <p className="text-stone-600">{entry.description} · {formatDay(entry.entry_date)} · {formatPeso(entry.amount_centavos)}</p>
        {entry.review_note && <p className="mt-1 text-sm text-amber-800">{entry.review_note}</p>}
      </div>
      {error && <ErrorBox message={error} />}
      {canWrite && (
        <>
          <Field label={t.form.amount} htmlFor={`amt-${entry.id}`}
            hint={<p className="text-sm text-stone-600">{t.form.available(formatPeso(available))}</p>}>
            <input id={`amt-${entry.id}`} inputMode="decimal" value={amountText}
              onChange={(e) => setAmountText(e.target.value)} className={inputClass} />
          </Field>
          <Field label={t.form.date} htmlFor={`date-${entry.id}`}>
            <input id={`date-${entry.id}`} type="date" value={date}
              onChange={(e) => e.target.value && setDate(e.target.value)} className={inputClass} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Button variant="danger" disabled={busy}
              onClick={() => run(() => api.deleteEntry(entry.id), t.review.confirmDiscard)}>
              {t.review.discard}
            </Button>
            <Button disabled={busy || amount === null}
              onClick={() => run(() => api.resolveEntry(entry.id, amount!, entry.description, date))}>
              {t.review.fix}
            </Button>
          </div>
        </>
      )}
    </Card>
  )
}
