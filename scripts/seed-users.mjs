// One-time setup: invites the admin and the editor and emails them a sign-in link.
// 1. Put the secret key in .env.local yourself (never in git, never in chat):
//      SUPABASE_SECRET_KEY=sb_secret_...
// 2. Run (PowerShell):
//      $env:ADMIN_EMAIL="you@example.com"; $env:EDITOR_EMAIL="editor@example.com"; npm run seed:users
// The URL comes from VITE_SUPABASE_URL in .env.local; SITE_URL defaults to the Vercel address.
import { createClient } from '@supabase/supabase-js'

const env = process.env
const SUPABASE_URL = env.SUPABASE_URL || env.VITE_SUPABASE_URL
const SECRET = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY
const { ADMIN_EMAIL, EDITOR_EMAIL } = env
const SITE_URL = env.SITE_URL || 'https://lubiledgerclone.vercel.app'
for (const [k, v] of Object.entries({ SUPABASE_URL, SUPABASE_SECRET_KEY: SECRET, ADMIN_EMAIL, EDITOR_EMAIL })) {
  if (!v) {
    console.error(`Missing ${k}. See the comment at the top of this file.`)
    process.exit(1)
  }
}

const admin = createClient(SUPABASE_URL, SECRET, { auth: { persistSession: false, autoRefreshToken: false } })

for (const [email, role] of [[ADMIN_EMAIL, 'admin'], [EDITOR_EMAIL, 'editor']]) {
  const e = email.trim().toLowerCase()
  const { error: inviteError } = await admin.from('invites').upsert({ email: e, role })
  if (inviteError) throw inviteError
  const { error } = await admin.auth.admin.inviteUserByEmail(e, { redirectTo: SITE_URL })
  if (error && !/already/i.test(error.message)) throw error
  console.log(`${role}: ${e} ${error ? '(already had a login)' : '(invite email sent)'}`)
}
