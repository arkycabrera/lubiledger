// One-time setup: invites the admin and the editor and emails them a sign-in link.
// Usage (PowerShell):
//   $env:SUPABASE_URL="https://xxxx.supabase.co"; $env:SUPABASE_SERVICE_ROLE_KEY="..."
//   $env:ADMIN_EMAIL="arky@example.com"; $env:EDITOR_EMAIL="wife@example.com"
//   $env:SITE_URL="https://your-app.vercel.app"
//   node scripts/seed-users.mjs
// The service role key is secret: run this on your own computer only, never commit it.
import { createClient } from '@supabase/supabase-js'

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, ADMIN_EMAIL, EDITOR_EMAIL, SITE_URL } = process.env
for (const [k, v] of Object.entries({ SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, ADMIN_EMAIL, EDITOR_EMAIL })) {
  if (!v) {
    console.error(`Missing ${k}. See the comment at the top of this file.`)
    process.exit(1)
  }
}

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })

for (const [email, role] of [[ADMIN_EMAIL, 'admin'], [EDITOR_EMAIL, 'editor']]) {
  const e = email.trim().toLowerCase()
  const { error: inviteError } = await admin.from('invites').upsert({ email: e, role })
  if (inviteError) throw inviteError
  const { error } = await admin.auth.admin.inviteUserByEmail(e, { redirectTo: SITE_URL })
  if (error && !/already/i.test(error.message)) throw error
  console.log(`${role}: ${e} ${error ? '(already had a login)' : '(invite email sent)'}`)
}
