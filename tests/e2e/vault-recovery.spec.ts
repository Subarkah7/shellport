import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { MASTER, addHost, confirmRecoveryKey, launchApp, setupVault } from './app'

const NEW_PASSWORD = 'password-baru-123'

async function lock(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Lock now' }).click()
  await expect(page.getByRole('heading', { name: 'Vault terkunci' })).toBeVisible()
}

async function unlock(page: Page, password: string): Promise<void> {
  await page.getByLabel('Master password').fill(password)
  await page.getByRole('button', { name: 'Buka vault' }).click()
}

async function openSettings(page: Page): Promise<void> {
  await page.locator('aside nav').getByRole('button', { name: 'Settings' }).click()
}

test('lupa master password: pulihkan dengan recovery key, data tetap ada', async () => {
  const { page, close } = await launchApp()
  try {
    const key = await setupVault(page)
    expect(key).toMatch(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/)
    await addHost(page, 'server-penting')
    await lock(page)

    await page.getByRole('button', { name: 'Lupa master password? Pakai recovery key' }).click()
    // Salah ketik satu karakter → checksum menolak.
    const typo = (key[0] === 'A' ? 'B' : 'A') + key.slice(1)
    await page.getByLabel('Recovery key').fill(typo)
    await page.getByLabel('Master password baru', { exact: true }).fill(NEW_PASSWORD)
    await page.getByLabel('Ulangi master password baru').fill(NEW_PASSWORD)
    await page.getByRole('button', { name: 'Pulihkan vault' }).click()
    await expect(page.getByRole('alert')).toContainText('salah ketik')

    // Format longgar (huruf kecil, tanpa tanda hubung) tetap diterima.
    await page.getByLabel('Recovery key').fill(key.toLowerCase().replace(/-/g, ' '))
    await page.getByRole('button', { name: 'Pulihkan vault' }).click()
    await expect(page.getByText('server-penting')).toBeVisible()

    await lock(page)
    await unlock(page, MASTER)
    await expect(page.getByRole('alert')).toContainText('Master password salah')
    await unlock(page, NEW_PASSWORD)
    await expect(page.getByText('server-penting')).toBeVisible()
  } finally {
    await close()
  }
})

test('Settings: ganti master password dan buat recovery key baru', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'shellport-recovery-'))
  const file = join(dir, 'recovery.txt')
  const { page, close } = await launchApp({ SHELLPORT_TEST_RECOVERY_FILE: file })
  try {
    const oldKey = await setupVault(page)
    await openSettings(page)
    await expect(page.getByTestId('recovery-status')).toContainText('Recovery key aktif')

    // Ganti master password.
    await page.getByRole('button', { name: 'Ganti master password' }).click()
    const dlg = page.getByRole('dialog')
    await dlg.getByLabel('Master password saat ini').fill('salah-sekali')
    await dlg.getByLabel('Master password baru', { exact: true }).fill(NEW_PASSWORD)
    await dlg.getByLabel('Ulangi master password baru').fill(NEW_PASSWORD)
    await dlg.getByRole('button', { name: 'Ganti password' }).click()
    await expect(dlg.getByRole('alert')).toContainText('saat ini salah')
    await dlg.getByLabel('Master password saat ini').fill(MASTER)
    await dlg.getByRole('button', { name: 'Ganti password' }).click()
    await expect(dlg).toBeHidden()

    // Recovery key baru, disimpan ke file.
    await page.getByRole('button', { name: 'Buat recovery key baru' }).click()
    await page.getByRole('button', { name: 'Simpan ke file…' }).click()
    await expect(page.getByTestId('recovery-note')).toContainText('Tersimpan')
    const newKey = await confirmRecoveryKey(page)
    expect(newKey).not.toBe(oldKey)
    expect(readFileSync(file, 'utf8')).toContain(newKey)
    expect(statSync(file).mode & 0o777).toBe(0o600)

    // Recovery key lama tidak berlaku lagi; yang baru berlaku.
    await lock(page)
    await page.getByRole('button', { name: 'Lupa master password? Pakai recovery key' }).click()
    await page.getByLabel('Recovery key').fill(oldKey)
    await page.getByLabel('Master password baru', { exact: true }).fill('pw-ketiga-1234')
    await page.getByLabel('Ulangi master password baru').fill('pw-ketiga-1234')
    await page.getByRole('button', { name: 'Pulihkan vault' }).click()
    await expect(page.getByRole('alert')).toContainText('bukan milik vault ini')
    await page.getByLabel('Recovery key').fill(newKey)
    await page.getByRole('button', { name: 'Pulihkan vault' }).click()
    await expect(page.getByText('Shellport', { exact: true })).toBeVisible()
  } finally {
    await close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('vault tanpa recovery key menampilkan pengingat setelah unlock', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'shellport-e2e-'))
  // App ditutup di tengah onboarding → vault ada, recovery key belum dipasang.
  const first = await launchApp({}, dataDir)
  await first.page.getByLabel('Master password', { exact: true }).fill(MASTER)
  await first.page.getByLabel('Ulangi master password').fill(MASTER)
  await first.page.getByRole('button', { name: 'Buat vault' }).click()
  await expect(first.page.getByRole('heading', { name: 'Simpan recovery key' })).toBeVisible()
  await first.app.close()

  const { page, close } = await launchApp({}, dataDir)
  try {
    await expect(
      page.getByRole('button', { name: 'Lupa master password? Pakai recovery key' })
    ).toHaveCount(0)
    await unlock(page, MASTER)
    const reminder = page.getByTestId('recovery-reminder')
    await expect(reminder).toBeVisible()
    await reminder.getByRole('button', { name: 'Buat recovery key' }).click()
    await confirmRecoveryKey(page)
    await openSettings(page)
    await expect(page.getByTestId('recovery-status')).toContainText('Recovery key aktif')
  } finally {
    await close()
  }
})
