// The app talks to one Backend. With Supabase settings present it's the real database;
// without them it's a demo that keeps sample data on this device, so the app can be
// tried before the database is set up.
import { realBackend } from './api'
import { demoBackend } from './demo'
import { isConfigured } from './supabase'
import type { Account, AddKind, Entry, HistoryRow, Person, Profile, Role } from './types'

export interface LedgerData {
  accounts: Account[]
  entries: Entry[]
  profiles: Profile[]
}

/** What the Add form submits. For a transfer, account_id is the fund and wallet_id the heir. */
export interface NewEntry {
  client_id: string
  kind: AddKind
  account_id: string
  wallet_id?: string
  amount_centavos: number
  description: string
  entry_date: string
}

export interface AuthUser {
  id: string
  email: string
}

export interface Backend {
  demo: boolean
  getUser(): Promise<AuthUser | null>
  onAuthChange(cb: (u: AuthUser | null) => void): () => void
  signOut(): Promise<void>
  sendLoginLink(email: string): Promise<void>
  verifyLoginCode(email: string, code: string): Promise<void>
  fetchMyRole(): Promise<Role | null>
  fetchLedger(): Promise<LedgerData>
  fetchHistory(entryIds: string[]): Promise<HistoryRow[]>
  createEntry(n: NewEntry): Promise<void>
  editEntry(id: string, n: Omit<NewEntry, 'client_id'>, transferGroupId: string | null): Promise<void>
  deleteEntry(id: string): Promise<void>
  restoreEntry(id: string): Promise<void>
  resolveEntry(id: string, amount: number, description: string, date: string): Promise<void>
  setDisplayName(name: string): Promise<void>
  listPeople(): Promise<Person[]>
  setUserRole(email: string, role: Role): Promise<void>
  revokeAccess(email: string): Promise<void>
  invitePerson(email: string, role: Role): Promise<{ existing: boolean }>
}

export const api: Backend = isConfigured ? realBackend : demoBackend
