// Add or edit an entry. Pickers instead of typing wherever possible; the available
// balance shows live and blocks a too-big amount before it ever reaches the server.
import { useMemo, useState, type FormEvent } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Button, ErrorBox, Field, Loading, Screen, inputClass } from '../components/ui'
import { t } from '../i18n'
import { friendlyError } from '../lib/api'
import { api } from '../lib/backend'
import { todayManila } from '../lib/dates'
import { availableAt } from '../lib/ledger'
import { centavosToInput, formatPeso, parsePeso } from '../lib/money'
import type { Account, AddKind, Entry } from '../lib/types'
import { transferPartner, useLedger } from '../state/ledger'

const KINDS: AddKind[] = ['income', 'expense', 'transfer', 'withdrawal']

export default function EntryForm() {
  const { id } = useParams()
  const { data, entryById } = useLedger()
  if (!data) return <Screen title={id ? t.form.editTitle : t.form.addTitle} back><Loading /></Screen>
  if (id) {
    const entry = entryById.get(id)
    if (!entry) return <Screen title={t.form.editTitle} back><ErrorBox message={t.entry.notFound} /></Screen>
    return <Form key={id} editing={entry} />
  }
  return <Form />
}

function addKindOf(e: Entry): AddKind {
  return e.kind === 'transfer_out' || e.kind === 'transfer_in' ? 'transfer' : e.kind
}

function Form({ editing }: { editing?: Entry }) {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { data, accountById, refresh } = useLedger()
  const entries = data!.entries
  const active = data!.accounts.filter((a) => !a.archived)
  const funds = active.filter((a) => a.type === 'fund')
  const wallets = active.filter((a) => a.type === 'wallet')

  // Initial values: from the entry being edited, or from ?kind=&account= on the Add link.
  const init = useMemo(() => {
    if (editing) {
      const partner = transferPartner(entries, editing)
      const out = editing.kind === 'transfer_in' ? partner! : editing
      const inn = editing.kind === 'transfer_in' ? editing : partner
      return {
        kind: addKindOf(editing),
        fundId: accountById.get(out.account_id)?.type === 'fund' ? out.account_id : '',
        walletId: editing.kind === 'withdrawal' ? editing.account_id : inn?.account_id ?? '',
        amount: centavosToInput(editing.amount_centavos),
        date: editing.entry_date,
        description: editing.description,
      }
    }
    const preset = accountById.get(params.get('account') ?? '')
    const kindParam = params.get('kind') as AddKind | null
    return {
      kind: kindParam && KINDS.includes(kindParam) ? kindParam : preset?.type === 'wallet' ? ('withdrawal' as AddKind) : null,
      fundId: preset?.type === 'fund' ? preset.id : funds.length === 1 ? funds[0].id : '',
      walletId: preset?.type === 'wallet' ? preset.id : '',
      amount: '',
      date: todayManila(),
      description: '',
    }
  }, [editing, entries, accountById, params, funds])

  const [kind, setKind] = useState<AddKind | null>(init.kind)
  const [fundId, setFundId] = useState(init.fundId)
  const [walletId, setWalletId] = useState(init.walletId)
  const [amountText, setAmountText] = useState(init.amount)
  const [date, setDate] = useState(init.date)
  const [description, setDescription] = useState(init.description)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [touched, setTouched] = useState(false)
  // One id per form: pressing Save twice (or a retry) can never add the entry twice.
  const [clientId] = useState(() => crypto.randomUUID())

  const amount = parsePeso(amountText)
  const needsFund = kind === 'income' || kind === 'expense' || kind === 'transfer'
  const needsWallet = kind === 'transfer' || kind === 'withdrawal'
  const spendFrom = kind === 'expense' || kind === 'transfer' ? fundId : kind === 'withdrawal' ? walletId : ''

  // Entries being edited are left out of the available calculation.
  const editIds = useMemo(() => {
    if (!editing) return []
    const p = transferPartner(entries, editing)
    return p ? [editing.id, p.id] : [editing.id]
  }, [editing, entries])

  const available = spendFrom
    ? availableAt(entries, spendFrom, date, {
        excludeIds: editIds,
        createdAt: editing?.created_at,
      })
    : null
  const tooMuch = available !== null && amount !== null && amount > available
  const spendName = accountById.get(spendFrom)?.name ?? ''

  async function submit(e: FormEvent) {
    e.preventDefault()
    setTouched(true)
    setError(null)
    if (!kind) return
    if ((needsFund && !fundId) || (needsWallet && !walletId)) return setError(t.form.needAccount)
    if (amount === null) return setError(t.form.badAmount)
    if (!description.trim()) return setError(t.form.needDescription)
    if (tooMuch) return setError(t.form.tooMuch(spendName, formatPeso(available!)))

    const payload = {
      kind,
      account_id: kind === 'withdrawal' ? walletId : fundId,
      wallet_id: kind === 'transfer' ? walletId : undefined,
      amount_centavos: amount,
      description: description.trim(),
      entry_date: date,
    }
    setBusy(true)
    try {
      if (editing) await api.editEntry(editing.id, payload, editing.transfer_group_id)
      else await api.createEntry({ ...payload, client_id: clientId })
      await refresh()
      // Edit was opened from the entry's detail screen: go back to it.
      if (editing) navigate(-1)
      else navigate(`/account/${payload.account_id}`, { replace: true })
    } catch (err) {
      setError(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  const title = editing ? t.form.editTitle : t.form.addTitle

  // Step 1: what happened?
  if (!kind) {
    return (
      <Screen title={title} back>
        <h2 className="text-xl font-semibold">{t.form.whatKind}</h2>
        <div className="flex flex-col gap-3">
          {KINDS.map((k) => (
            <button key={k} type="button" onClick={() => setKind(k)}
              className="flex min-h-20 flex-col items-start justify-center rounded-2xl bg-white px-5 py-3 text-left shadow-sm ring-1 ring-stone-200 active:bg-maroon-50">
              <span className="text-xl font-semibold text-maroon-700">{t.kinds[k]}</span>
              <span className="text-stone-600">{t.kindHelp[k]}</span>
            </button>
          ))}
        </div>
      </Screen>
    )
  }

  // Which kinds can an edit switch between? Only income <-> expense on a fund.
  const canChangeKind = !editing || kind === 'income' || kind === 'expense'
  const kindChoices: AddKind[] = editing ? ['income', 'expense'] : KINDS

  return (
    <Screen title={title} back>
      <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
        <div className="flex items-center justify-between gap-2 rounded-2xl bg-maroon-50 px-4 py-2">
          <span className="text-lg font-semibold text-maroon-700">{t.kinds[kind]}</span>
          {canChangeKind && (
            editing ? (
              <select aria-label={t.entry.kind} value={kind} onChange={(e) => setKind(e.target.value as AddKind)}
                className="min-h-12 rounded-xl border-2 border-maroon-100 bg-white px-3">
                {kindChoices.map((k) => <option key={k} value={k}>{t.kinds[k]}</option>)}
              </select>
            ) : (
              <Button variant="ghost" onClick={() => setKind(null)}>{t.form.change}</Button>
            )
          )}
        </div>

        {needsFund && (
          <Picker label={t.form.fund} accounts={funds} value={fundId} onChange={setFundId} columns={2} />
        )}
        {needsWallet && (
          <Picker label={t.form.heir} accounts={wallets} value={walletId} onChange={setWalletId} columns={3} />
        )}

        <Field label={t.form.amount} htmlFor="amount"
          hint={available !== null && (
            <p className={`font-semibold ${tooMuch ? 'text-red-700' : 'text-stone-600'}`} aria-live="polite">
              {tooMuch ? t.form.tooMuch(spendName, formatPeso(available)) : t.form.available(formatPeso(available))}
            </p>
          )}>
          <input id="amount" inputMode="decimal" autoComplete="off" placeholder="0.00" value={amountText}
            onChange={(e) => setAmountText(e.target.value.replace(/[^\d.,]/g, ''))}
            aria-invalid={touched && amount === null}
            className={`${inputClass} text-2xl font-semibold tabular-nums ${tooMuch ? 'border-red-600' : ''}`} />
        </Field>

        <Field label={t.form.date} htmlFor="date">
          <input id="date" type="date" required value={date} max="2100-12-31"
            onChange={(e) => e.target.value && setDate(e.target.value)} className={inputClass} />
        </Field>

        <Field label={t.form.description} htmlFor="description">
          <input id="description" value={description} onChange={(e) => setDescription(e.target.value)}
            placeholder={t.form.descriptionPlaceholder[kind]} autoComplete="off" enterKeyHint="done"
            className={inputClass} />
        </Field>

        {error && <ErrorBox message={error} />}

        <Button type="submit" disabled={busy || tooMuch} className="min-h-14 text-xl">
          {busy ? t.saving : t.save}
        </Button>
      </form>
    </Screen>
  )
}

function Picker({ label, accounts, value, onChange, columns }: {
  label: string
  accounts: Account[]
  value: string
  onChange: (id: string) => void
  columns: 2 | 3
}) {
  return (
    <fieldset>
      <legend className="mb-2 font-semibold text-stone-700">{label}</legend>
      <div className={`grid gap-2 ${columns === 2 ? 'grid-cols-2' : 'grid-cols-3'}`}>
        {accounts.map((a) => (
          <button key={a.id} type="button" onClick={() => onChange(a.id)} aria-pressed={value === a.id}
            className={`min-h-12 rounded-xl border-2 px-2 text-base font-semibold ${
              value === a.id ? 'border-maroon-700 bg-maroon-700 text-white' : 'border-stone-300 bg-white text-stone-800 active:bg-maroon-50'
            }`}>
            {a.name}
          </button>
        ))}
      </div>
    </fieldset>
  )
}
