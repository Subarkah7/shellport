import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import type { PreloginResponse, RecoverStartResponse } from '../../src/shared/account'
import { HostInputSchema } from '../../src/shared/hosts'
import {
  buildPasswordChange,
  buildRecoverFinish,
  derivePasswordKeys,
  recoveryKeys
} from '../../src/main/account/account-crypto'
import { formatRecoveryKey } from '../../src/main/vault/recovery-key'
import { makeDevice } from '../../tests/helpers/sync'
import {
  TEST_KDF,
  httpTransport,
  login,
  registerVerified,
  startServer,
  type TestServer
} from './helpers'

const KEY_TEXT = readFileSync(resolve(__dirname, '../../tests/fixtures/ssh/test_ed25519'), 'utf8')
let s: TestServer
beforeAll(async () => {
  s = await startServer()
})
afterAll(async () => s.close())

/** Semua representasi umum sebuah buffer rahasia. */
const forms = (b: Buffer): string[] => [
  b.toString('base64'),
  b.toString('hex'),
  b.toString('base64url')
]

it('server tidak pernah menerima maupun menyimpan password, AK, recovery key, atau isi host', async () => {
  const PASSWORD = 'password-akun-rahasia-1'
  const NEW_PASSWORD = 'password-akun-rahasia-2'
  const acc = await registerVerified(s, 'privasi@example.com', PASSWORD)
  const { session } = await login(s, acc)

  // Sync data berisi rahasia.
  const mac = makeDevice({ transport: () => httpTransport(s, session!) }, session!.ak)
  const k = mac.keys.import('kunci-produksi', KEY_TEXT)
  mac.hosts.upsertHost(
    HostInputSchema.parse({
      label: 'label-rahasia',
      hostname: 'db-rahasia.internal',
      username: 'root',
      authType: 'password',
      password: 'pw-ssh-rahasia'
    })
  )
  mac.hosts.upsertHost(
    HostInputSchema.parse({
      label: 'k',
      hostname: '10.9.9.9',
      username: 'u',
      authType: 'key',
      keyId: k.id
    })
  )
  mac.knownHosts.trust('kh-rahasia.internal', 22, 'ssh-ed25519', 'SHA256:fp-rahasia')
  await mac.engine.sync()

  // Ganti password lalu pulihkan dengan recovery key.
  const pre = await s.call<PreloginResponse>({
    method: 'POST',
    url: '/auth/prelogin',
    payload: { email: acc.email }
  })
  const cur = await derivePasswordKeys(PASSWORD, pre.body.salt, pre.body.kdf)
  await s.call({
    method: 'POST',
    url: '/auth/change-password',
    headers: session!.auth,
    payload: await buildPasswordChange(acc.ak, cur.authKey, NEW_PASSWORD, TEST_KDF)
  })
  const start = await s.call<RecoverStartResponse>({
    method: 'POST',
    url: '/auth/recover/start',
    payload: {
      email: acc.email,
      recoveryAuth: recoveryKeys(acc.recoveryEntropy).authKey.toString('base64')
    }
  })
  const fin = await buildRecoverFinish(
    acc.email,
    acc.recoveryEntropy,
    start.body.wrappedAkRecovery,
    'password-ketiga-3',
    TEST_KDF
  )
  await s.call({ method: 'POST', url: '/auth/recover/finish', payload: fin.request })
  mac.h.close()

  const forbidden = [
    PASSWORD,
    NEW_PASSWORD,
    'password-ketiga-3',
    ...forms(acc.ak),
    ...forms(acc.recoveryEntropy),
    formatRecoveryKey(acc.recoveryEntropy),
    formatRecoveryKey(acc.recoveryEntropy).replace(/-/g, ''),
    'pw-ssh-rahasia',
    'label-rahasia',
    'db-rahasia',
    'kh-rahasia',
    'fp-rahasia',
    'kunci-produksi',
    'OPENSSH PRIVATE KEY'
  ]

  const received = s.requests.map((r) => r.body).join('\n')
  expect(received.length).toBeGreaterThan(1000)
  for (const f of forbidden) expect(received, `request berisi ${f.slice(0, 12)}…`).not.toContain(f)

  // Isi seluruh database server.
  const tables = [
    'users',
    'devices',
    'sessions',
    'records',
    'subscriptions',
    'audit_log',
    'email_tokens'
  ]
  let dump = ''
  for (const t of tables) {
    const r = await s.db.execute(sql.raw(`SELECT row_to_json(x)::text AS j FROM ${t} x`))
    dump += r.rows.map((row) => (row as { j: string }).j).join('\n')
  }
  expect(dump).toContain('privasi@example.com')
  for (const f of forbidden) expect(dump, `DB berisi ${f.slice(0, 12)}…`).not.toContain(f)
  // authKey yang dikirim juga tidak disimpan mentah (hanya hash Argon2id).
  for (const f of forms(cur.authKey)) expect(dump).not.toContain(f)
  expect(dump).toMatch(/\$argon2id\$/)
})
