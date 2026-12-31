import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { t } from '../i18n'
import { api } from '../lib/backend'

// ---------- Icons (inline, tiny) ----------
const paths = {
  back: 'M15 18l-6-6 6-6',
  plus: 'M12 5v14M5 12h14',
  gear: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09a1.65 1.65 0 00-1-1.51 1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09a1.65 1.65 0 001.51-1 1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z',
  people: 'M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75',
  chart: 'M3 3v18h18M7 15l4-4 3 3 5-6',
  chevron: 'M9 18l6-6-6-6',
  alert: 'M12 9v4M12 17h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z',
}
export function Icon({ name, className = 'h-6 w-6' }: { name: keyof typeof paths; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={2}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  )
}

// ---------- Screen frame ----------
export function Screen({ title, back, actions, children }: {
  title: string
  /** Where Back goes; true = browser history. Omit on the home screen. */
  back?: string | true
  actions?: ReactNode
  children: ReactNode
}) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  // Each screen starts at the top.
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col">
      {api.demo && <DemoBanner />}
      <header className="sticky top-0 z-10 flex min-h-14 items-center gap-1 bg-maroon-700 px-2 text-white shadow">
        {back && (
          <button
            type="button"
            onClick={() => (back === true ? navigate(-1) : navigate(back))}
            className="flex h-12 w-12 items-center justify-center rounded-full active:bg-maroon-800"
            aria-label={t.back}
          >
            <Icon name="back" />
          </button>
        )}
        <h1 className={`flex-1 truncate text-xl font-semibold ${back ? '' : 'pl-3'}`}>{title}</h1>
        {actions}
      </header>
      <main className="flex flex-1 flex-col gap-4 p-4 pb-28">{children}</main>
    </div>
  )
}

export function HeaderLink({ to, icon, label }: { to: string; icon: keyof typeof paths; label: string }) {
  return (
    <Link to={to} aria-label={label} title={label}
      className="flex h-12 w-12 items-center justify-center rounded-full active:bg-maroon-800">
      <Icon name={icon} />
    </Link>
  )
}

function DemoBanner() {
  return (
    <div className="bg-amber-200 px-4 py-1 text-center text-sm text-amber-900">
      Demo mode: sample data on this device only
    </div>
  )
}

// ---------- Buttons ----------
type Variant = 'primary' | 'secondary' | 'danger' | 'ghost'
const variants: Record<Variant, string> = {
  primary: 'bg-maroon-700 text-white active:bg-maroon-800 disabled:bg-stone-400',
  secondary: 'bg-white text-maroon-700 ring-2 ring-maroon-700 active:bg-maroon-50 disabled:text-stone-400 disabled:ring-stone-300',
  danger: 'bg-white text-red-700 ring-2 ring-red-700 active:bg-red-50',
  ghost: 'text-maroon-700 active:bg-maroon-50',
}
export function Button({ variant = 'primary', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      {...props}
      className={`flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 text-lg font-semibold ${variants[variant]} ${className}`}
    />
  )
}

// ---------- Cards, messages ----------
export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-2xl bg-white p-4 shadow-sm ${className}`}>{children}</section>
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-xl bg-red-50 p-4 text-red-800 ring-1 ring-red-200">
      <Icon name="alert" className="mt-0.5 h-5 w-5 shrink-0" />
      <div className="flex-1">
        <p>{message}</p>
        {onRetry && (
          <button type="button" onClick={onRetry} className="mt-2 min-h-12 font-semibold underline">
            {t.retry}
          </button>
        )}
      </div>
    </div>
  )
}

export function Notice({ children }: { children: ReactNode }) {
  return <p className="rounded-xl bg-green-50 p-4 text-green-800 ring-1 ring-green-200" role="status">{children}</p>
}

export function Loading() {
  return <p className="py-10 text-center text-stone-500" role="status">{t.loading}</p>
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="px-1 pt-2 text-sm font-semibold uppercase tracking-wide text-stone-500">{children}</h2>
}

// ---------- Form fields ----------
export function Field({ label, htmlFor, hint, children }: { label: string; htmlFor: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="font-semibold text-stone-700">{label}</label>
      {children}
      {hint}
    </div>
  )
}

export const inputClass =
  'min-h-12 w-full rounded-xl border-2 border-stone-300 bg-white px-4 text-lg focus:border-maroon-700 focus:outline-none'
