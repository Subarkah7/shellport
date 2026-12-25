import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { clickMenu, launchApp, setupVault } from './app'

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }

test('menu Tentang Shellport menampilkan versi, juga saat vault belum dibuka', async () => {
  const { app, page, close } = await launchApp()
  try {
    // Vault belum dibuat (layar terkunci) — dialog tetap bisa dibuka.
    await expect(page.getByRole('heading', { name: 'Buat master password' })).toBeVisible()
    await clickMenu(app, 'Tentang Shellport')
    const dialog = page.getByTestId('about-dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByTestId('about-version')).toHaveText(`Versi ${version}`)
    await expect(dialog).toContainText('Electron')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()

    // Setelah unlock, menu yang sama tetap bekerja.
    await setupVault(page)
    await clickMenu(app, 'Tentang Shellport')
    await expect(page.getByTestId('about-version')).toHaveText(`Versi ${version}`)
  } finally {
    await close()
  }
})
