import { useState, type FormEvent } from 'react'
import { Button, ErrorBox, Field, inputClass } from '../components/ui'
import { t } from '../i18n'
import { friendlyError } from '../lib/api'
import { api } from '../lib/backend'
import { DEMO_EMAILS } from '../lib/demo'

export default function Login() {
  const [email, setEmail] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function send(e: FormEvent) {
    e.preventDefault()
    const clean = email.trim().toLowerCase()
    if (!clean) return
    setBusy(true)
    setError(null)
    try {
      await api.sendLoginLink(clean)
      setSentTo(clean)
    } catch (err) {
      setError(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  async function verify(e: FormEvent) {
    e.preventDefault()
    if (!sentTo) return
    setBusy(true)
    setError(null)
    try {
      await api.verifyLoginCode(sentTo, code.trim())
    } catch {
      setError(t.login.badCode)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 p-6">
      <div className="flex flex-col items-center gap-3 text-center">
        <img src="/pwa-192.png" alt="" width={88} height={88} className="rounded-3xl shadow" />
        <h1 className="text-3xl font-bold text-maroon-700">{t.appName}</h1>
        <p className="text-stone-600">{t.tagline}</p>
      </div>

      {error && <ErrorBox message={error} />}

      {!sentTo ? (
        <form onSubmit={send} className="flex flex-col gap-4 rounded-2xl bg-white p-5 shadow-sm">
          <h2 className="text-xl font-semibold">{t.login.title}</h2>
          <p className="text-stone-600">{t.login.intro}</p>
          <Field label={t.login.email} htmlFor="email">
            <input id="email" type="email" inputMode="email" autoComplete="email" required
              value={email} onChange={(e) => setEmail(e.target.value)}
              placeholder={t.login.emailPlaceholder} className={inputClass} />
          </Field>
          <Button type="submit" disabled={busy}>{busy ? t.login.sending : t.login.send}</Button>
          {api.demo && (
            <p className="text-sm text-stone-500">
              Demo: sign in as {DEMO_EMAILS.map((d, i) => (
                <span key={d}>{i > 0 && ', '}
                  <button type="button" className="min-h-8 font-semibold text-maroon-700 underline" onClick={() => setEmail(d)}>{d}</button>
                </span>
              ))}
            </p>
          )}
        </form>
      ) : (
        <div className="flex flex-col gap-4 rounded-2xl bg-white p-5 shadow-sm">
          <h2 className="text-xl font-semibold">{t.login.sentTitle}</h2>
          <p className="text-stone-700">{t.login.sent(sentTo)}</p>
          <form onSubmit={verify} className="flex flex-col gap-3">
            <Field label={t.login.codeIntro} htmlFor="code">
              <input id="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={8}
                value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                className={`${inputClass} tracking-[0.4em]`} aria-label={t.login.code} />
            </Field>
            <Button type="submit" variant="secondary" disabled={busy || code.length < 6}>
              {busy ? t.login.verifying : t.login.verify}
            </Button>
          </form>
          <Button variant="ghost" onClick={() => { setSentTo(null); setCode(''); setError(null) }}>
            {t.login.differentEmail}
          </Button>
        </div>
      )}
    </main>
  )
}
