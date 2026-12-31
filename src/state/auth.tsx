import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, type AuthUser } from '../lib/backend'
import type { Role } from '../lib/types'

type AuthState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'signedIn'; user: AuthUser; role: Role | null }

interface AuthContextValue {
  state: AuthState
  signOut: () => Promise<void>
  /** Re-read the role (after an admin changes it). */
  refreshRole: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)
const roleCacheKey = (uid: string) => `lubiledger-role-${uid}`

/** The role comes from the database; a cached copy lets the app open offline. */
async function loadRole(user: AuthUser): Promise<Role | null> {
  try {
    const role = await api.fetchMyRole()
    if (role) localStorage.setItem(roleCacheKey(user.id), role)
    else localStorage.removeItem(roleCacheKey(user.id))
    return role
  } catch {
    return (localStorage.getItem(roleCacheKey(user.id)) as Role | null) ?? null
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' })

  const apply = useCallback(async (user: AuthUser | null) => {
    if (!user) return setState({ status: 'signedOut' })
    setState({ status: 'signedIn', user, role: await loadRole(user) })
  }, [])

  useEffect(() => {
    let alive = true
    api.getUser().then((u) => {
      if (alive) void apply(u)
    })
    const off = api.onAuthChange((u) => {
      if (alive) void apply(u)
    })
    return () => {
      alive = false
      off()
    }
  }, [apply])

  const value: AuthContextValue = {
    state,
    signOut: async () => {
      if (state.status === 'signedIn') localStorage.removeItem(roleCacheKey(state.user.id))
      await api.signOut()
      setState({ status: 'signedOut' })
    },
    refreshRole: async () => {
      if (state.status === 'signedIn') setState({ ...state, role: await loadRole(state.user) })
    },
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth outside AuthProvider')
  return ctx
}

/** The signed-in user with a role. Only use inside screens shown to members. */
export function useMe() {
  const { state } = useAuth()
  if (state.status !== 'signedIn' || !state.role) throw new Error('useMe without a member')
  const role = state.role
  return {
    user: state.user,
    role,
    // Mirrors can_write_entries() in the database. Owner decision: admin and editor.
    canWrite: role === 'admin' || role === 'editor',
    isAdmin: role === 'admin',
  }
}
