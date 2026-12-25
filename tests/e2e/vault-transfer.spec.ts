import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import {
  acceptHostKeyIfAsked,
  addHost,
  confirmRecoveryKey,
  launchApp,
  searchTerminal,
  setupVault,
  sshServerUp
} from './app'

test.beforeAll(async () => {
  if (!(await sshServerUp()))
    throw new Error('Server uji SSH tidak jalan. Jalankan: npm run test:ssh:up')
})

test('pindah perangkat: export di "MacBook", import di "Mac mini", lalu connect', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'shellport-transfer-'))
  const file = join(dir, 'backup.shellport')
  const env = { SHELLPORT_TEST_EXPORT_FILE: file, SHELLPORT_TEST_VAULT_FILE: file }
  const openSettings = async (page: import('@playwright/test').Page): Promise<void> => {
    await page.locator('aside nav').getByRole('button', { name: 'Settings' }).click()
  }

  try {
    // ── "MacBook" ────────────────────────────────────────────────────────
    const a = await launchApp(env)
    await setupVault(a.page)
    await addHost(a.page, 'server-pindahan')
    await openSettings(a.page)
    const exp = a.page.getByTestId('export-card')
    await exp.getByLabel('Password export').fill('backup-password-1')
    await exp.getByLabel('Ulangi password').fill('backup-password-1')
    await exp.getByRole('button', { name: 'Export ke file…' }).click()
    await expect(a.page.getByTestId('export-message')).toContainText('Tersimpan')
    await a.close()

    expect(statSync(file).mode & 0o777).toBe(0o600)
    const text = readFileSync(file, 'utf8')
    expect(text).not.toContain('shellport-test') // password server tidak terbaca
    expect(text).not.toContain('server-pindahan')

    // ── "Mac mini" (vault baru, master password berbeda) ─────────────────
    const b = await launchApp(env)
    await b.page.getByLabel('Master password', { exact: true }).fill('master-macmini-2')
    await b.page.getByLabel('Ulangi master password').fill('master-macmini-2')
    await b.page.getByRole('button', { name: 'Buat vault' }).click()
    await confirmRecoveryKey(b.page)
    await openSettings(b.page)
    const imp = b.page.getByTestId('import-card')
    await imp.getByRole('button', { name: 'Pilih file…' }).click()
    await expect(b.page.getByTestId('import-file-name')).toHaveText('backup.shellport')

    await imp.getByLabel('Password file').fill('password-keliru')
    await imp.getByRole('button', { name: 'Buka' }).click()
    await expect(imp.getByRole('alert')).toHaveText('Password salah atau file rusak')

    await imp.getByLabel('Password file').fill('backup-password-1')
    await imp.getByRole('button', { name: 'Buka' }).click()
    const preview = b.page.getByTestId('vault-import-preview')
    await expect(preview.locator('[data-entity="hosts"]')).toContainText('Host100')
    await imp.getByRole('button', { name: 'Import', exact: true }).click()
    await expect(b.page.getByTestId('vault-import-done')).toContainText('1 host')

    // Host muncul dan bisa langsung connect dengan password yang ikut pindah.
    await b.page.locator('aside nav').getByRole('button', { name: 'Hosts' }).click()
    const host = b.page.locator('[data-host-id]', { hasText: 'server-pindahan' })
    await host.dblclick()
    await acceptHostKeyIfAsked(b.page)
    await expect(b.page.locator('[data-tab-id]')).toHaveAttribute('data-status', 'connected')
    await b.page.locator('[data-pane-id] textarea').first().focus()
    await b.page.keyboard.type('echo "pindah-$((40+2))"')
    await b.page.keyboard.press('Enter')
    await expect.poll(() => searchTerminal(b.app, b.page, 'pindah-42')).toBe('1/1')
    await b.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
