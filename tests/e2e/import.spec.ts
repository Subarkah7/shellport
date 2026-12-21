import { chmodSync, copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import {
  acceptHostKeyIfAsked,
  launchApp,
  searchTerminal,
  setupVault,
  sshServerUp,
  type Launched
} from './app'

let l: Launched
let dir: string

test.beforeAll(async () => {
  if (!(await sshServerUp()))
    throw new Error('Server uji SSH tidak jalan. Jalankan: npm run test:ssh:up')
})

test.beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'shellport-import-e2e-'))
  const key = join(dir, 'id_test')
  copyFileSync(resolve(__dirname, '../fixtures/ssh/test_ed25519'), key)
  chmodSync(key, 0o600)
  const config = join(dir, 'config')
  writeFileSync(
    config,
    `
Host docker-imported
  HostName 127.0.0.1
  Port 2222
  User shellport
  IdentityFile ${key}
  LocalForward 15432 localhost:5432

Host internal-imported
  HostName ssh-target
  Port 2222
  User shellport
  ProxyJump docker-imported
  IdentityFile ${key}

Host *
  ServerAliveInterval 30
`
  )
  l = await launchApp({ SHELLPORT_SSH_CONFIG: config })
})

test.afterEach(async () => {
  await l.close()
  rmSync(dir, { recursive: true, force: true })
})

test('import ~/.ssh/config → host, key, jump, forward → connect lewat jump host', async () => {
  const { app, page } = l
  await setupVault(page)

  await page.getByRole('button', { name: 'Import dari ~/.ssh/config' }).click()
  await page.getByRole('button', { name: 'Baca ~/.ssh/config' }).click()
  const rows = page.getByTestId('import-candidates').locator('[data-candidate]')
  await expect(rows).toHaveCount(2)
  await expect(page.locator('[data-candidate="internal-imported"]')).toContainText(
    'via docker-imported'
  )
  await expect(page.locator('[data-candidate="docker-imported"]')).toContainText('1 forward')

  await page.getByLabel('Masukkan ke grup').fill('Lab')
  await page.getByRole('button', { name: 'Import 2 host' }).click()
  const summary = page.getByTestId('import-summary')
  await expect(summary).toContainText('2 host diimpor')
  await expect(summary).toContainText('1 SSH key baru')
  // Kedua host memakai file key yang sama → diimpor sekali, dipakai bersama.
  await expect(summary).not.toContainText('dipakai ulang')
  await expect(summary).toContainText('1 preset port forwarding')
  await expect(summary).toContainText('1 grup baru')
  await page.getByRole('button', { name: 'Selesai' }).click()

  const internal = page.locator('[data-host-id]', { hasText: 'internal-imported' })
  await expect(internal).toContainText('via docker-imported')
  await expect(page.locator('[data-group]', { hasText: 'Lab' })).toContainText('2')

  // Connect ke host internal (hanya terjangkau lewat jump host) memakai key hasil import.
  await internal.dblclick()
  await acceptHostKeyIfAsked(page, '127.0.0.1:2222') // jump host
  await acceptHostKeyIfAsked(page, 'ssh-target:2222') // host tujuan
  await expect(page.locator('[data-tab-id]')).toHaveAttribute('data-status', 'connected')
  await page.locator('[data-pane-id] textarea').first().focus()
  await page.keyboard.type('echo "on-$(hostname)-$((2*3))"')
  await page.keyboard.press('Enter')
  await expect.poll(() => searchTerminal(app, page, 'on-ssh-target-6')).toBe('1/1')
})
