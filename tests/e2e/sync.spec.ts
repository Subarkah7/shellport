import { spawn, execFileSync, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import type { ShellportApi } from '../../src/shared/ipc'
import { addHost, confirmRecoveryKey, launchApp, setupVault, type Launched } from './app'

declare global {
  interface Window {
    api: ShellportApi
  }
}

/**
 * Sync end-to-end (M13): dua instance Shellport + server sync sungguhan (server/dist/server.mjs)
 * dengan Postgres test (`npm run test:ssh:up`). Link verifikasi email diambil dari log server.
 */
const ROOT = resolve(__dirname, '../..')
const PG = 'postgres://shellport:shellport-test@127.0.0.1:5433'
const PASSWORD = 'password-akun-e2e-1'
const EMAIL = `e2e-${randomBytes(4).toString('hex')}@example.com`

let port = 0
let dbName = ''
let proc: ChildProcess | null = null
let logs = ''

function pgUp(): Promise<boolean> {
  return new Promise((res) => {
    const s = createConnection(5433, '127.0.0.1')
    s.setTimeout(1000)
    s.once('connect', () => (s.destroy(), res(true)))
    s.once('error', () => res(false))
    s.once('timeout', () => (s.destroy(), res(false)))
  })
}

function freePort(): Promise<number> {
  return new Promise((res) => {
    const srv = createServer()
    srv.listen(0, '127.0.0.1', () => {
      const p = (srv.address() as { port: number }).port
      srv.close(() => res(p))
    })
  })
}

function psql(sql: string): void {
  execFileSync(
    'docker',
    ['exec', 'shellport-test-postgres', 'psql', '-U', 'shellport', '-c', sql],
    { stdio: 'ignore' }
  )
}

async function startServer(): Promise<void> {
  proc = spawn(process.execPath, [resolve(ROOT, 'server/dist/server.mjs')], {
    env: {
      ...process.env,
      DATABASE_URL: `${PG}/${dbName}`,
      SERVER_SECRET: 'e2e-secret-0123456789abcdef0123456789abcdef',
      PUBLIC_URL: `http://127.0.0.1:${port}`,
      PORT: String(port),
      HOST: '127.0.0.1',
      LOG_LEVEL: 'warn'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  proc.stdout!.on('data', (d: Buffer) => (logs += d.toString()))
  proc.stderr!.on('data', (d: Buffer) => (logs += d.toString()))
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return
    } catch {
      /* belum siap */
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`server sync tidak start:\n${logs}`)
}

async function stopServer(): Promise<void> {
  if (!proc) return
  const p = proc
  proc = null
  await new Promise<void>((r) => {
    p.once('exit', () => r())
    p.kill('SIGTERM')
  })
}

/** Buka link verifikasi terakhir untuk email dari log server (LogMailer). */
async function verifyEmail(email: string): Promise<void> {
  await expect.poll(() => logs.includes(email)).toBe(true)
  const tokens = [...logs.matchAll(/verify-email\?token=([A-Za-z0-9_-]+)/g)]
  const token = tokens.at(-1)?.[1]
  if (!token) throw new Error('link verifikasi tidak ditemukan di log server')
  const res = await fetch(`http://127.0.0.1:${port}/verify-email?token=${token}`)
  expect(res.status).toBe(200)
}

async function openAccountSettings(page: Page): Promise<void> {
  await page.locator('aside nav').getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByRole('heading', { name: 'Akun & sync' })).toBeVisible()
}

const hostItem = (page: Page, label: string): ReturnType<Page['locator']> =>
  page.locator('[data-host-id]', { hasText: label })

/** Tunggu sampai perangkat selesai sync dan tidak ada perubahan yang menunggu (status di main). */
async function waitSynced(page: Page, timeout = 15_000): Promise<void> {
  await expect
    .poll(
      async () => {
        const s = await page.evaluate(() => window.api.account.summary())
        return `${s.status.state}:${s.status.pending}`
      },
      { timeout }
    )
    .toBe('idle:0')
}

async function goHosts(page: Page): Promise<void> {
  await page.locator('aside nav').getByRole('button', { name: 'Hosts' }).click()
}

/** Ubah label host lewat API renderer (jalur IPC yang sama dengan form). */
async function renameHost(page: Page, label: string, next: string): Promise<void> {
  await page.evaluate(
    async ([from, to]) => {
      const h = (await window.api.hosts.list()).find((x) => x.label === from)!
      const r = await window.api.hosts.upsert({
        id: h.id,
        label: to!,
        hostname: h.hostname,
        port: h.port,
        username: h.username,
        authType: h.authType,
        keyId: h.keyId,
        jumpHostId: h.jumpHostId,
        groupId: h.groupId,
        tags: h.tags,
        color: h.color
      })
      if (!r.ok) throw new Error(r.error)
    },
    [label, next]
  )
}

test.beforeAll(async () => {
  if (!(await pgUp())) throw new Error('Postgres test tidak jalan. Jalankan: npm run test:ssh:up')
  if (!existsSync(resolve(ROOT, 'server/dist/server.mjs'))) {
    execFileSync('npm', ['--prefix', resolve(ROOT, 'server'), 'run', 'build'], { stdio: 'ignore' })
  }
  dbName = `e2e_${randomBytes(5).toString('hex')}`
  psql(`CREATE DATABASE ${dbName}`)
  port = await freePort()
  await startServer()
})

test.afterAll(async () => {
  await stopServer()
  if (dbName) psql(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
})

test('akun & sync: tautkan vault, perangkat kedua, hapus, konflik, offline, recovery', async () => {
  test.setTimeout(240_000)
  const env = { SHELLPORT_SYNC_URL: `http://127.0.0.1:${port}` }
  let a: Launched | null = null
  let b: Launched | null = null
  try {
    // ── A: vault lokal berisi data → daftar akun → tautkan ─────────────────
    a = await launchApp(env)
    await setupVault(a.page)
    await addHost(a.page, 'server-sync')
    await openAccountSettings(a.page)
    await a.page.getByLabel('Email').fill(EMAIL)
    await a.page.getByLabel('Password akun', { exact: true }).fill(PASSWORD)
    await a.page.getByLabel('Ulangi password akun').fill(PASSWORD)
    await a.page.getByRole('button', { name: 'Buat akun' }).click()
    const recoveryKey = await confirmRecoveryKey(a.page)
    await expect(a.page.getByTestId('verify-step')).toBeVisible()
    await verifyEmail(EMAIL)
    await a.page.getByLabel('Password akun', { exact: true }).fill(PASSWORD)
    await a.page.getByRole('button', { name: 'Masuk & tautkan' }).click()
    await expect(a.page.getByTestId('sync-state')).toHaveAttribute('data-state', 'idle', {
      timeout: 20_000
    })
    await expect(a.page.getByTestId('sync-indicator')).toHaveAttribute('data-state', 'idle')
    await expect(a.page.getByTestId('plan')).toContainText('Pro')

    // ── B: perangkat baru masuk ke akun → data A muncul ≤ 5 detik ──────────
    b = await launchApp(env)
    await b.page.getByRole('button', { name: 'Sudah punya akun Shellport? Masuk' }).click()
    await b.page.getByLabel('Email').fill(EMAIL)
    await b.page.getByLabel('Password akun').fill(PASSWORD)
    await b.page.getByRole('button', { name: 'Masuk', exact: true }).click()
    await expect(hostItem(b.page, 'server-sync')).toBeVisible({ timeout: 5_000 })

    // ── B membuat host → A menariknya saat sync dipicu ────────────────────
    await addHost(b.page, 'dari-b')
    await waitSynced(b.page)
    await goHosts(a.page)
    await a.page.getByTestId('sync-indicator').click()
    await expect(hostItem(a.page, 'dari-b')).toBeVisible({ timeout: 5_000 })

    // ── Hapus di A → hilang di B ──────────────────────────────────────────
    await a.page.evaluate(async () => {
      const h = (await window.api.hosts.list()).find((x) => x.label === 'dari-b')!
      await window.api.hosts.delete(h.id)
    })
    await waitSynced(a.page)
    await b.page.getByTestId('sync-indicator').click()
    await expect(hostItem(b.page, 'dari-b')).toHaveCount(0, { timeout: 5_000 })

    // ── Konflik: ubah host yang sama di dua perangkat ─────────────────────
    await renameHost(a.page, 'server-sync', 'versi-a')
    await renameHost(b.page, 'server-sync', 'versi-b')
    for (let i = 0; i < 3; i++) {
      await a.page.evaluate(() => window.api.account.syncNow())
      await b.page.evaluate(() => window.api.account.syncNow())
    }
    const labelOf = async (p: Page): Promise<string[]> =>
      p.evaluate(async () =>
        (await window.api.hosts.list()).map((h) => h.label).filter((l) => l.startsWith('versi'))
      )
    const la = await labelOf(a.page)
    expect(la).toHaveLength(1)
    expect(await labelOf(b.page)).toEqual(la)
    const conflicts =
      (await a.page.evaluate(() => window.api.account.conflicts())).length +
      (await b.page.evaluate(() => window.api.account.conflicts())).length
    expect(conflicts).toBeGreaterThan(0)
    const loserPage = (await a.page.evaluate(() => window.api.account.conflicts())).length
      ? a.page
      : b.page
    await openAccountSettings(loserPage)
    await expect(loserPage.getByTestId('conflicts')).toContainText(
      la[0] === 'versi-a' ? 'versi-b' : 'versi-a'
    )

    // ── Offline: server mati, A tetap bisa dipakai; perubahan terkirim saat online ─
    await stopServer()
    await goHosts(a.page)
    await addHost(a.page, 'saat-offline')
    await expect(a.page.getByTestId('sync-indicator')).toHaveAttribute('data-state', 'offline', {
      timeout: 10_000
    })
    await startServer()
    await a.page.getByTestId('sync-indicator').click()
    await expect(a.page.getByTestId('sync-indicator')).toHaveAttribute('data-state', 'idle', {
      timeout: 15_000
    })
    await goHosts(b.page)
    await b.page.getByTestId('sync-indicator').click()
    await expect(hostItem(b.page, 'saat-offline')).toBeVisible({ timeout: 5_000 })

    // ── Lupa password akun: recovery key dari layar terkunci ──────────────
    await a.page.getByRole('button', { name: 'Lock now' }).click()
    await a.page.getByRole('button', { name: 'Lupa password akun? Pakai recovery key' }).click()
    await a.page.getByLabel('Recovery key akun').fill(recoveryKey.toLowerCase())
    await a.page.getByLabel('Password akun baru', { exact: true }).fill('password-akun-e2e-2')
    await a.page.getByLabel('Ulangi password akun baru').fill('password-akun-e2e-2')
    await a.page.getByRole('button', { name: 'Pulihkan akun' }).click()
    await expect(hostItem(a.page, 'saat-offline')).toBeVisible({ timeout: 15_000 })
    await a.page.getByRole('button', { name: 'Lock now' }).click()
    await a.page.getByLabel('Master password').fill('password-akun-e2e-2')
    await a.page.getByRole('button', { name: 'Buka vault' }).click()
    await expect(hostItem(a.page, 'saat-offline')).toBeVisible()

    // B: sesi berakhir karena password berubah → perlu masuk lagi.
    await b.page.getByTestId('sync-indicator').click()
    await expect(b.page.getByTestId('sync-indicator')).toHaveAttribute('data-state', 'reauth', {
      timeout: 10_000
    })
  } finally {
    await a?.close()
    await b?.close()
  }
})
