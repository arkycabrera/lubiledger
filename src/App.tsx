import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { Button, Loading } from './components/ui'
import { t } from './i18n'
import Account from './screens/Account'
import EntryDetail from './screens/EntryDetail'
import EntryForm from './screens/EntryForm'
import Home from './screens/Home'
import Login from './screens/Login'
import Review from './screens/Review'
import Settings from './screens/Settings'
import { useAuth, useMe } from './state/auth'
import { LedgerProvider } from './state/ledger'

// Less-used screens load on demand to keep the first load small on cheap phones.
const People = lazy(() => import('./screens/People'))
const Report = lazy(() => import('./screens/Report'))

export default function App() {
  const { state, signOut } = useAuth()

  if (state.status === 'loading') return <Loading />
  if (state.status === 'signedOut') return <Login />
  if (!state.role) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6 text-center">
        <h1 className="text-2xl font-bold text-maroon-700">{t.noAccess.title}</h1>
        <p className="text-stone-700">{t.noAccess.body}</p>
        <p className="break-all text-sm text-stone-500">{state.user.email}</p>
        <Button variant="secondary" onClick={() => void signOut()}>{t.settings.signOut}</Button>
      </main>
    )
  }

  return (
    <LedgerProvider key={state.user.id}>
      <Suspense fallback={<Loading />}>
        <MemberRoutes />
      </Suspense>
    </LedgerProvider>
  )
}

function MemberRoutes() {
  const { canWrite, isAdmin } = useMe()
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/account/:id" element={<Account />} />
      <Route path="/entry/:id" element={<EntryDetail />} />
      <Route path="/review" element={<Review />} />
      <Route path="/report" element={<Report />} />
      <Route path="/settings" element={<Settings />} />
      {/* Write screens only exist for writers; the database refuses anyone else anyway. */}
      {canWrite && <Route path="/add" element={<EntryForm />} />}
      {canWrite && <Route path="/entry/:id/edit" element={<EntryForm />} />}
      {isAdmin && <Route path="/people" element={<People />} />}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
