import { t } from './i18n'
import { isConfigured } from './lib/supabase'

export default function App() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-6 p-6 text-center">
      <img src="/pwa-192.png" alt="" width={96} height={96} className="rounded-3xl shadow" />
      <div>
        <h1 className="text-3xl font-bold text-maroon-700">{t.appName}</h1>
        <p className="text-stone-600">{t.tagline}</p>
      </div>
      <section className="w-full rounded-2xl bg-white p-5 text-left shadow-sm">
        <h2 className="mb-2 text-lg font-semibold">{t.setup.title}</h2>
        <p className="text-stone-700">{isConfigured ? t.setup.configured : t.setup.notConfigured}</p>
      </section>
      <p className="text-sm text-stone-500">{t.version(__APP_VERSION__)}</p>
    </main>
  )
}
