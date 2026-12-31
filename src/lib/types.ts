export type Role = 'admin' | 'editor' | 'viewer'
export type AccountType = 'fund' | 'wallet'
export type EntryKind = 'income' | 'expense' | 'transfer_out' | 'transfer_in' | 'withdrawal'
/** What the editor picks on the Add screen. A transfer becomes two entries. */
export type AddKind = 'income' | 'expense' | 'transfer' | 'withdrawal'

export interface Account {
  id: string
  type: AccountType
  name: string
  sort_order: number
  archived: boolean
}

export interface Entry {
  id: string
  client_id: string
  account_id: string
  kind: EntryKind
  amount_centavos: number
  description: string
  /** Asia/Manila calendar date, 'YYYY-MM-DD'. Never converted through UTC. */
  entry_date: string
  transfer_group_id: string | null
  status: 'posted' | 'needs_review'
  review_note: string | null
  created_by: string
  created_at: string
  deleted_at: string | null
  deleted_by: string | null
}

export interface Profile {
  id: string
  email: string
  display_name: string | null
  role: Role
}

export interface HistoryRow {
  id: string
  entry_id: string
  action: 'create' | 'edit' | 'delete' | 'restore' | 'resolve'
  before: Partial<Entry> | null
  after: Partial<Entry> | null
  changed_by: string
  changed_at: string
}

export interface Person {
  email: string
  role: Role
  display_name: string | null
  user_id: string | null
  has_signed_in: boolean
  invited_at: string
}
