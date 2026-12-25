import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import type { FastifyInstance, InjectOptions } from 'fastify'
import pg from 'pg'
import {
  MIN_KDF,
  type KdfParams,
  type LoginResponse,
  type PreloginResponse
} from '../../src/shared/account'
import type { PullResponse, PushRecord, PushResponse, SyncTransport } from '../../src/shared/sync'
import {
  buildRegistration,
  derivePasswordKeys,
  unwrapAk
} from '../../src/main/account/account-crypto'
import { buildApp } from '../src/app'
import { openDb, type Db } from '../src/db/client'
import { MemoryMailer } from '../src/mailer'

export const ADMIN_URL =
  process.env['TEST_DATABASE_URL'] ?? 'postgres://shellport:shellport-test@127.0.0.1:5433/shellport'
/** KDF minimum yang diterima server → test cepat. */
export const TEST_KDF: KdfParams = { name: 'argon2id', ...MIN_KDF }
export const SECRET = 'test-server-secret-0123456789abcdef0123456789'

export interface TestServer {
  app: FastifyInstance
  db: Db
  mailer: MemoryMailer
  clock: { now: Date }
  /** Semua body request yang diterima server (untuk uji privasi). */
  requests: { url: string; body: string }[]
  call: <T = unknown>(opts: InjectOptions) => Promise<{ status: number; body: T }>
  close: () => Promise<void>
}

/** Database Postgres baru per file test + app dengan mailer palsu & jam yang bisa diatur. */
export async function startServer(
  opts: { rateLimit?: { max: number; timeWindow: number } } = {}
): Promise<TestServer> {
  const name = `t_${randomBytes(6).toString('hex')}`
  const admin = new pg.Client({ connectionString: ADMIN_URL })
  await admin.connect()
  await admin.query(`CREATE DATABASE ${name}`)
  await admin.end()
  const url = new URL(ADMIN_URL)
  url.pathname = `/${name}`
  const handle = await openDb(url.toString(), resolve(__dirname, '../drizzle'))
  const mailer = new MemoryMailer()
  const clock = { now: new Date('2027-01-01T00:00:00Z') }
  const app = await buildApp({
    db: handle.db,
    config: {
      SERVER_SECRET: SECRET,
      PUBLIC_URL: 'https://sync.example.test',
      TRIAL_PLAN: 'pro',
      TRUST_PROXY: false
    },
    mailer,
    now: () => clock.now,
    rateLimit: opts.rateLimit ?? false
  })
  const requests: TestServer['requests'] = []
  app.addHook('preHandler', async (req) => {
    requests.push({ url: req.url, body: req.body === undefined ? '' : JSON.stringify(req.body) })
  })
  return {
    app,
    db: handle.db,
    mailer,
    clock,
    requests,
    call: async <T>(o: InjectOptions) => {
      const res = await app.inject(o)
      return { status: res.statusCode, body: (res.body ? res.json() : undefined) as T }
    },
    close: async () => {
      await app.close()
      await handle.close()
      const a = new pg.Client({ connectionString: ADMIN_URL })
      await a.connect()
      await a.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
      await a.end()
    }
  }
}

export interface Account {
  email: string
  password: string
  ak: Buffer
  recoveryEntropy: Buffer
}

/** Daftar + verifikasi email lewat link di email palsu. */
export async function registerVerified(
  s: TestServer,
  email: string,
  password = 'password-akun-1'
): Promise<Account> {
  const reg = await buildRegistration(email, password, TEST_KDF)
  const r = await s.call({ method: 'POST', url: '/auth/register', payload: reg.request })
  if (r.status !== 202) throw new Error(`register ${r.status}`)
  const token = lastVerifyToken(s, email)
  const v = await s.call({ method: 'POST', url: '/auth/verify-email', payload: { token } })
  if (v.status !== 200) throw new Error(`verify ${v.status}`)
  return { email, password, ak: reg.ak, recoveryEntropy: reg.recoveryEntropy }
}

export function lastVerifyToken(s: TestServer, email: string): string {
  const mail = [...s.mailer.sent].reverse().find((m) => m.to === email && /token=/.test(m.text))
  const m = mail && /token=([A-Za-z0-9_-]+)/.exec(mail.text)
  if (!m) throw new Error('email verifikasi tidak ditemukan')
  return m[1]!
}

export interface Session extends LoginResponse {
  ak: Buffer
  auth: { authorization: string }
}

/** Login seperti client: prelogin → derivasi kunci → login → buka AK. */
export async function login(
  s: TestServer,
  acc: Pick<Account, 'email' | 'password'>,
  device = { name: 'MacBook', platform: 'darwin' },
  extra: { deviceId?: string; replaceDeviceId?: string } = {}
): Promise<{ status: number; session?: Session; body: unknown }> {
  const pre = await s.call<PreloginResponse>({
    method: 'POST',
    url: '/auth/prelogin',
    payload: { email: acc.email }
  })
  const keys = await derivePasswordKeys(acc.password, pre.body.salt, pre.body.kdf)
  const r = await s.call<LoginResponse>({
    method: 'POST',
    url: '/auth/login',
    payload: { email: acc.email, authKey: keys.authKey.toString('base64'), device, ...extra }
  })
  if (r.status !== 200) return { status: r.status, body: r.body }
  const ak = unwrapAk(keys.wrapKey, r.body.wrappedAk)
  return {
    status: 200,
    body: r.body,
    session: { ...r.body, ak, auth: { authorization: `Bearer ${r.body.accessToken}` } }
  }
}

/** Transport HTTP untuk SyncEngine (M11) di atas app.inject — client & server sungguhan. */
export function httpTransport(
  s: TestServer,
  session: { auth: { authorization: string } }
): SyncTransport & {
  lastPushStatus: number
} {
  const t = {
    lastPushStatus: 0,
    pull: async (since: number): Promise<PullResponse> => {
      const r = await s.call<PullResponse>({
        method: 'GET',
        url: `/sync/records?since=${since}`,
        headers: session.auth
      })
      if (r.status !== 200) throw new Error(`pull ${r.status} ${JSON.stringify(r.body)}`)
      return r.body
    },
    push: async (records: PushRecord[]): Promise<PushResponse> => {
      const r = await s.call<PushResponse>({
        method: 'POST',
        url: '/sync/records',
        headers: session.auth,
        payload: { records }
      })
      t.lastPushStatus = r.status
      if (r.status !== 200 && r.status !== 409)
        throw new Error(`push ${r.status} ${JSON.stringify(r.body)}`)
      return r.body
    }
  }
  return t
}
