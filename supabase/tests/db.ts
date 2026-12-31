// Test helper: boots an in-process Postgres (PGlite), applies the auth stub and all
// migrations, and creates test users. Lets the database rules be tested without Docker.
import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')

export const USERS = {
  admin: { id: '00000000-0000-0000-0000-00000000000a', email: 'admin@example.com', role: 'admin' },
  editor: { id: '00000000-0000-0000-0000-00000000000e', email: 'editor@example.com', role: 'editor' },
  viewer: { id: '00000000-0000-0000-0000-00000000000f', email: 'viewer@example.com', role: 'viewer' },
} as const
export type Who = keyof typeof USERS | 'anon'

export class TestDb {
  constructor(public pg: PGlite) {}

  static async create(): Promise<TestDb> {
    const pg = new PGlite()
    await pg.exec(readFileSync(join(root, 'tests', 'auth_stub.sql'), 'utf8'))
    const dir = join(root, 'migrations')
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      await pg.exec(readFileSync(join(dir, f), 'utf8'))
    }
    for (const u of Object.values(USERS)) {
      await pg.query('insert into public.invites (email, role) values ($1, $2)', [u.email, u.role])
      await pg.query('insert into auth.users (id, email) values ($1, $2)', [u.id, u.email])
    }
    return new TestDb(pg)
  }

  /** Run SQL as a given user, through RLS, like a client calling the API. */
  async as<T = Record<string, unknown>>(who: Who, sql: string, params: unknown[] = []): Promise<T[]> {
    const role = who === 'anon' ? 'anon' : 'authenticated'
    const claims = who === 'anon' ? '' : JSON.stringify({ sub: USERS[who].id, role })
    return this.pg.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [claims])
      await tx.exec(`set local role ${role}`)
      const res = await tx.query<T>(sql, params)
      return res.rows
    })
  }

  /** Run SQL as the database owner (bypasses RLS) for setup and inspection. */
  async sql<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.pg.query<T>(sql, params)).rows
  }

  async accountId(name: string): Promise<string> {
    const [r] = await this.sql<{ id: string }>('select id from accounts where name = $1', [name])
    return r.id
  }

  async balance(name: string): Promise<number> {
    const [r] = await this.sql<{ b: string }>('select account_balance(id)::text b from accounts where name = $1', [name])
    return Number(r.b)
  }

  /** Editor adds an income/expense/withdrawal. Amount in pesos for readability. */
  async add(kind: string, account: string, pesos: number, date: string, description = kind, who: Who = 'editor') {
    const [r] = await this.as<{ id: string }>(
      who,
      'select (create_entry(gen_random_uuid(), $1, $2, $3, $4, $5)).id',
      [await this.accountId(account), kind, Math.round(pesos * 100), description, date],
    )
    return r.id
  }

  async transfer(fund: string, wallet: string, pesos: number, date: string, description = 'allowance') {
    const [r] = await this.as<{ g: string }>(
      'editor',
      'select create_transfer(gen_random_uuid(), $1, $2, $3, $4, $5) g',
      [await this.accountId(fund), await this.accountId(wallet), Math.round(pesos * 100), description, date],
    )
    return r.g
  }
}

export async function errorOf(p: Promise<unknown>): Promise<string> {
  try {
    await p
  } catch (e) {
    return (e as Error).message
  }
  throw new Error('expected the database to refuse, but it succeeded')
}
