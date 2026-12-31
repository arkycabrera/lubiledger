import { Link } from 'react-router-dom'
import { Card, ErrorBox, HeaderLink, Icon, Loading, Screen, SectionTitle } from '../components/ui'
import { t } from '../i18n'
import { formatPeso } from '../lib/money'
import type { Account } from '../lib/types'
import { useMe } from '../state/auth'
import { useLedger } from '../state/ledger'

export default function Home() {
  const { canWrite, isAdmin } = useMe()
  const { data, loading, error, refresh, balances, needsReview } = useLedger()

  const accounts = (data?.accounts ?? []).filter((a) => !a.archived)
  const funds = accounts.filter((a) => a.type === 'fund')
  const wallets = accounts.filter((a) => a.type === 'wallet')
  const total = accounts.reduce((sum, a) => sum + (balances.get(a.id) ?? 0), 0)

  return (
    <Screen
      title={t.appName}
      actions={
        <>
          <HeaderLink to="/report" icon="chart" label={t.home.report} />
          {isAdmin && <HeaderLink to="/people" icon="people" label={t.home.people} />}
          <HeaderLink to="/settings" icon="gear" label={t.home.settings} />
        </>
      }
    >
      {error && <ErrorBox message={error} onRetry={refresh} />}
      {!data && loading && <Loading />}

      {data && (
        <>
          <div className="rounded-2xl bg-maroon-700 p-5 text-white shadow">
            <p className="text-maroon-100">{t.home.total}</p>
            <p className="text-4xl font-bold tabular-nums">{formatPeso(total)}</p>
          </div>

          {needsReview.length > 0 && (
            <Link to="/review" className="flex min-h-14 items-center gap-3 rounded-2xl bg-amber-100 p-4 font-semibold text-amber-900 ring-2 ring-amber-400">
              <Icon name="alert" />
              <span className="flex-1">{t.home.needsReview(needsReview.length)}</span>
              <Icon name="chevron" />
            </Link>
          )}

          <SectionTitle>{t.home.funds}</SectionTitle>
          <div className="grid grid-cols-2 gap-3">
            {funds.map((a) => (
              <Link key={a.id} to={`/account/${a.id}`}
                className="flex min-h-28 flex-col justify-between rounded-2xl bg-white p-4 shadow-sm ring-1 ring-stone-200 active:bg-maroon-50">
                <span className="text-lg font-semibold text-shell">{a.name}</span>
                <span className="break-all text-xl font-bold tabular-nums">{formatPeso(balances.get(a.id) ?? 0)}</span>
              </Link>
            ))}
          </div>

          <SectionTitle>{t.home.wallets}</SectionTitle>
          <Card className="p-0">
            <ul className="divide-y divide-stone-100">
              {wallets.map((a) => <WalletRow key={a.id} account={a} balance={balances.get(a.id) ?? 0} />)}
            </ul>
          </Card>
          {accounts.length === 0 && <p className="text-center text-stone-500">{t.home.empty}</p>}
        </>
      )}

      {canWrite && data && (
        <Link to="/add"
          className="fixed bottom-6 left-1/2 z-20 flex h-16 -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-maroon-700 px-8 text-xl font-bold text-white shadow-lg active:bg-maroon-800">
          <Icon name="plus" className="h-7 w-7" />
          {t.home.add}
        </Link>
      )}
    </Screen>
  )
}

function WalletRow({ account, balance }: { account: Account; balance: number }) {
  return (
    <li>
      <Link to={`/account/${account.id}`} className="flex min-h-14 items-center gap-3 px-4 active:bg-maroon-50">
        <span className="flex-1 text-lg">{account.name}</span>
        <span className={`text-lg font-semibold tabular-nums ${balance === 0 ? 'text-stone-400' : ''}`}>{formatPeso(balance)}</span>
        <Icon name="chevron" className="h-5 w-5 text-stone-400" />
      </Link>
    </li>
  )
}
