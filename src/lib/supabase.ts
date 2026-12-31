import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
// The publishable key (sb_publishable_...) is the newer name for the public "anon" key.
// Either works; both are safe to ship in the app because RLS protects the data.
const publicKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY

/** True once the database settings are filled in (see README); otherwise the app runs in demo mode. */
export const isConfigured = Boolean(url && publicKey)

export const supabase = createClient(url || 'http://localhost:54321', publicKey || 'missing-key', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' },
})
