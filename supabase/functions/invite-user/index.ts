// Edge Function: invite someone to LubiLedger.
// 1. Records the invite through the caller's own session (the database checks they are admin).
// 2. Creates the login and emails a magic link, using the service role (never exposed to the app).
import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

// New key system: JSON maps keyed by name (use 'default'). Fall back to the legacy single keys.
function key(newName: string, legacyName: string): string {
  const raw = Deno.env.get(newName)
  if (raw) {
    try {
      const map = JSON.parse(raw) as Record<string, string>
      if (map.default) return map.default
      const first = Object.values(map)[0]
      if (first) return first
    } catch {
      // not JSON: fall through
    }
  }
  return Deno.env.get(legacyName) ?? ''
}

const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed' })

  const authorization = req.headers.get('Authorization')
  if (!authorization) return reply(401, { error: 'Not signed in.' })

  const { email, role, redirectTo } = await req.json().catch(() => ({}))
  if (typeof email !== 'string' || typeof role !== 'string') return reply(400, { error: 'Email and role are required.' })

  const url = Deno.env.get('SUPABASE_URL')!
  const asCaller = createClient(url, key('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY'), {
    global: { headers: { Authorization: authorization } },
  })
  const { error: inviteError } = await asCaller.rpc('add_invite', { p_email: email, p_role: role })
  if (inviteError) return reply(403, { error: inviteError.message })

  const admin = createClient(url, key('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { error } = await admin.auth.admin.inviteUserByEmail(email.trim().toLowerCase(), {
    redirectTo: typeof redirectTo === 'string' ? redirectTo : undefined,
  })
  if (error) {
    // Someone re-invited after removal already has a login; the invite row restores access.
    if (/already (been )?registered|already exists/i.test(error.message)) return reply(200, { ok: true, existing: true })
    return reply(400, { error: error.message })
  }
  return reply(200, { ok: true, existing: false })
})
