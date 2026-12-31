// Every word the app shows lives here, so a Bisaya file can be added later
// without touching any screen.
export const en = {
  appName: 'LubiLedger',
  tagline: 'Family copra bookkeeping',
  setup: {
    title: 'Almost ready',
    notConfigured: 'The app is not connected to its database yet. Fill in VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (see README).',
    configured: 'Connected settings found. Sign-in and the ledger screens come in the next milestone.',
  },
  version: (v: string) => `Version ${v}`,
} as const

export type Strings = typeof en
