import { mkdtempSync, rmSync } from 'node:fs'
import { createConnection } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  _electron as electron,
  expect,
  type ElectronApplication,
  type Page
} from '@playwright/test'

export const TEST_SSH = {
  hostname: '127.0.0.1',
  port: 2222,
  username: 'shellport',
  password: 'shellport-test'
}
export const MASTER = 'e2e-master-password'

export function sshServerUp(): Promise<boolean> {
  return new Promise((res) => {
    const s = createConnection(TEST_SSH.port, TEST_SSH.hostname)
    s.setTimeout(1000)
    s.once('connect', () => (s.destroy(), res(true)))
    s.once('error', () => res(false))
    s.once('timeout', () => (s.destroy(), res(false)))
  })
}

export interface Launched {
  app: ElectronApplication
  page: Page
  close: () => Promise<void>
}

/** Jalankan Shellport dengan folder data baru (tidak menyentuh data asli pengguna). */
export async function launchApp(
  extraEnv: Record<string, string> = {},
  dataDir = mkdtempSync(join(tmpdir(), 'shellport-e2e-'))
): Promise<Launched> {
  const packaged = process.env['SHELLPORT_E2E_APP']
  const app = await electron.launch({
    ...(packaged
      ? { executablePath: packaged, args: [] }
      : { args: [resolve(__dirname, '../..')] }),
    env: {
      ...process.env,
      SHELLPORT_USER_DATA: dataDir,
      // Jangan pernah memeriksa update ke GitHub dari test; spec update memberi feed sendiri.
      SHELLPORT_UPDATE_FEED: 'off',
      ...extraEnv
    } as Record<string, string>
  })
  const page = await app.firstWindow()
  return {
    app,
    page,
    close: async () => {
      await app.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  }
}

/** Klik item menu aplikasi (shortcut native tidak bisa dikirim lewat keyboard Playwright). */
export async function clickMenu(app: ElectronApplication, label: string): Promise<void> {
  await app.evaluate(({ Menu }, label) => {
    const walk = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const it of items) {
        if (it.label === label) return it
        const found = it.submenu ? walk(it.submenu.items) : undefined
        if (found) return found
      }
      return undefined
    }
    const item = walk(Menu.getApplicationMenu()?.items ?? [])
    if (!item) throw new Error(`Menu tidak ditemukan: ${label}`)
    item.click()
  }, label)
}

/** Buat vault baru + selesaikan langkah recovery key. @returns recovery key yang ditampilkan. */
export async function setupVault(page: Page): Promise<string> {
  await expect(page.getByRole('heading', { name: 'Buat master password' })).toBeVisible()
  await page.getByLabel('Master password', { exact: true }).fill(MASTER)
  await page.getByLabel('Ulangi master password').fill(MASTER)
  await page.getByRole('button', { name: 'Buat vault' }).click()
  await expect(page.getByRole('heading', { name: 'Simpan recovery key' })).toBeVisible()
  const key = await confirmRecoveryKey(page)
  await expect(page.getByText('Shellport', { exact: true })).toBeVisible()
  return key
}

/** Baca recovery key yang tampil, ketik ulang grup yang diminta, lalu Selesai. */
export async function confirmRecoveryKey(page: Page): Promise<string> {
  const keyBox = page.getByTestId('recovery-key')
  await expect(keyBox).not.toBeEmpty()
  const groups = await keyBox.locator('span').allTextContents()
  const label = page.locator('label[for="recovery-confirm"]')
  const n = Number(await label.getAttribute('data-group'))
  await page.getByLabel(/Ketik grup ke-/).fill(groups[n - 1] ?? '')
  await page.getByLabel('Saya sudah menyimpan recovery key ini di tempat aman.').check()
  await page.getByRole('button', { name: 'Selesai' }).click()
  return groups.join('-')
}

/** Tambah host lewat form UI. */
export async function addHost(page: Page, label: string): Promise<void> {
  await page.getByRole('button', { name: 'Host baru' }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Label').fill(label)
  await dialog.getByLabel('Hostname / IP').fill(TEST_SSH.hostname)
  await dialog.getByLabel('Port').fill(String(TEST_SSH.port))
  await dialog.getByLabel('Username').fill(TEST_SSH.username)
  await dialog.getByLabel('Password').fill(TEST_SSH.password)
  await dialog.getByRole('button', { name: 'Simpan' }).click()
  await expect(dialog).toBeHidden()
}

/**
 * Terima dialog host key. `target` ("host:port") memastikan yang diterima adalah dialog untuk host itu —
 * penting saat lewat jump host (dua dialog berurutan; dialog pertama masih beranimasi saat ditutup).
 */
export async function acceptHostKeyIfAsked(page: Page, target?: string): Promise<void> {
  const dialog = page.locator('[data-hostkey-check]', target ? { hasText: target } : {})
  await dialog.waitFor({ timeout: 15_000 })
  await dialog.getByRole('button', { name: 'Percaya & lanjutkan' }).click()
  await expect(dialog).toBeHidden()
}

/** Cari teks di buffer terminal pane aktif; kembalikan hitungan "i/n". */
export async function searchTerminal(
  app: ElectronApplication,
  page: Page,
  text: string
): Promise<string> {
  await clickMenu(app, 'Cari di terminal')
  const input = page.getByLabel('Cari di terminal')
  await input.fill(text)
  const count = page.getByTestId('search-count')
  await expect(count).not.toHaveText('')
  const result = (await count.textContent()) ?? ''
  await input.press('Escape')
  return result
}
