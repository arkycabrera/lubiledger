import { useState, type FormEvent } from 'react'
import { Button, Card, ErrorBox, Field, Notice, Screen, inputClass } from '../components/ui'
import { t } from '../i18n'
import { friendlyError } from '../lib/api'
import { api } from '../lib/backend'
import { resetDemo } from '../lib/demo'
import { useAuth, useMe } from '../state/auth'
import { useLedger } from '../state/ledger'

export default function Settings() {
  const { user, role } = useMe()
  const { signOut } = useAuth()
  const { profileById, refresh } = useLedger()
  const [name, setName] = useState(profileById.get(user.id)?.display_name ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  async function save(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setSaved(false)
    try {
      await api.setDisplayName(name)
      await refresh()
      setSaved(true)
    } catch (err) {
      setError(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen title={t.settings.title} back="/">
      {error && <ErrorBox message={error} />}
      {saved && <Notice>{t.form.saved}</Notice>}
      <Card>
        <form onSubmit={save} className="flex flex-col gap-3">
          <Field label={t.settings.displayName} htmlFor="name"
            hint={<p className="text-sm text-stone-500">{t.settings.displayNameHelp}</p>}>
            <input id="name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" className={inputClass} />
          </Field>
          <Button type="submit" disabled={busy}>{busy ? t.saving : t.save}</Button>
        </form>
      </Card>

      <Card className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{t.settings.install}</h2>
        <p className="text-stone-700">{t.settings.installAndroid}</p>
        <p className="text-stone-700">{t.settings.installIos}</p>
      </Card>

      <Card className="flex flex-col gap-3">
        <p className="break-all text-stone-700">{t.settings.signedInAs(user.email, t.roles[role])}</p>
        <Button variant="secondary" onClick={() => void signOut()}>{t.settings.signOut}</Button>
        {api.demo && (
          <Button variant="ghost" onClick={() => { resetDemo(); location.reload() }}>
            Reset demo data
          </Button>
        )}
      </Card>

      <p className="text-center text-sm text-stone-500">{t.version(__APP_VERSION__)}</p>
    </Screen>
  )
}
