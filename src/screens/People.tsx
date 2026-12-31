import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Button, Card, ErrorBox, Field, Loading, Notice, Screen, SectionTitle, inputClass } from '../components/ui'
import { t } from '../i18n'
import { friendlyError } from '../lib/api'
import { api } from '../lib/backend'
import type { Person, Role } from '../lib/types'
import { useAuth, useMe } from '../state/auth'

const ROLES: Role[] = ['viewer', 'editor', 'admin']

export default function People() {
  const { user } = useMe()
  const { refreshRole } = useAuth()
  const [people, setPeople] = useState<Person[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('viewer')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setPeople(await api.listPeople())
    } catch (e) {
      setError(friendlyError(e))
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  async function run(action: () => Promise<string | void>) {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const msg = await action()
      if (msg) setNotice(msg)
      await load()
      await refreshRole()
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setBusy(false)
      // The result message sits at the top of the screen.
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }

  function invite(e: FormEvent) {
    e.preventDefault()
    const clean = email.trim().toLowerCase()
    void run(async () => {
      const { existing } = await api.invitePerson(clean, role)
      setEmail('')
      return existing ? t.people.reinvited(clean) : t.people.invited(clean)
    })
  }

  return (
    <Screen title={t.people.title} back="/">
      {error && <ErrorBox message={error} />}
      {notice && <Notice>{notice}</Notice>}

      <Card>
        <form onSubmit={invite} className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold">{t.people.invite}</h2>
          <Field label={t.people.email} htmlFor="invite-email">
            <input id="invite-email" type="email" inputMode="email" required value={email}
              onChange={(e) => setEmail(e.target.value)} className={inputClass} />
          </Field>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-semibold text-stone-700">{t.people.role}</legend>
            {ROLES.map((r) => (
              <label key={r} className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border-2 px-4 py-2 ${role === r ? 'border-maroon-700 bg-maroon-50' : 'border-stone-200'}`}>
                <input type="radio" name="role" value={r} checked={role === r} onChange={() => setRole(r)} className="h-5 w-5 accent-maroon-700" />
                <span>
                  <span className="font-semibold">{t.roles[r]}</span>
                  <span className="block text-sm text-stone-600">{t.roleHelp[r]}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <Button type="submit" disabled={busy}>{busy ? t.people.sending : t.people.send}</Button>
        </form>
      </Card>

      <SectionTitle>{t.people.title}</SectionTitle>
      {!people ? <Loading /> : (
        <ul className="flex flex-col gap-3">
          {people.map((p) => {
            const isMe = p.email === user.email
            return (
              <li key={p.email}>
                <Card className="flex flex-col gap-3">
                  <div>
                    <p className="font-semibold">{p.display_name || p.email}{isMe && ` (${t.people.you})`}</p>
                    {p.display_name && <p className="break-all text-sm text-stone-600">{p.email}</p>}
                    {!p.has_signed_in && <p className="text-sm text-amber-700">{t.people.pending}</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="sr-only" htmlFor={`role-${p.email}`}>{t.people.changeRole}</label>
                    <select id={`role-${p.email}`} value={p.role} disabled={busy || isMe}
                      onChange={(e) => run(() => api.setUserRole(p.email, e.target.value as Role))}
                      className={`${inputClass} w-auto flex-1`}>
                      {ROLES.map((r) => <option key={r} value={r}>{t.roles[r]}</option>)}
                    </select>
                    {!isMe && (
                      <Button variant="danger" disabled={busy}
                        onClick={() => window.confirm(t.people.confirmRemove(p.email)) && run(() => api.revokeAccess(p.email))}>
                        {t.people.remove}
                      </Button>
                    )}
                  </div>
                </Card>
              </li>
            )
          })}
        </ul>
      )}
    </Screen>
  )
}
