import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from '@playwright/test'
import { launchApp, setupVault } from './app'

/**
 * Feed generic palsu dengan versi lebih baru. Di dev build: macOS dan Linux (non-AppImage)
 * memakai mode manual → hanya pemberitahuan, tidak ada unduhan. Windows (mode auto) akan
 * mencoba mengunduh, jadi dilewati di sini; unduh & pasang diuji manual dengan rilis nyata.
 */
const LATEST = `version: 99.0.0
files:
  - url: shellport-99.0.0-update.zip
    sha512: AAAA
    size: 1
path: shellport-99.0.0-update.zip
sha512: AAAA
releaseDate: '2026-12-25T00:00:00.000Z'
`

let server: Server
let feedUrl = ''
const requested: string[] = []

test.beforeAll(async () => {
  server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname
    requested.push(path)
    if (/^\/latest(-mac|-linux)?\.yml$/.test(path)) {
      res.writeHead(200, { 'content-type': 'text/yaml' }).end(LATEST)
    } else {
      res.writeHead(404).end()
    }
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  feedUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
})

test.afterAll(() => new Promise<void>((r) => server.close(() => r())))

test('versi baru terdeteksi dan ditawarkan untuk diunduh', async () => {
  test.skip(process.platform === 'win32', 'mode auto akan mencoba mengunduh')
  const { page, close } = await launchApp({ SHELLPORT_UPDATE_FEED: feedUrl })
  try {
    await setupVault(page)
    await page.locator('aside nav').getByRole('button', { name: 'Settings' }).click()
    await expect(page.getByTestId('app-version')).not.toBeEmpty()
    await page.getByRole('button', { name: 'Cek pembaruan' }).click()

    await expect(page.getByTestId('update-status')).toContainText('99.0.0 tersedia')
    await expect(page.getByRole('button', { name: 'Buka halaman unduhan' })).toBeVisible()
    const banner = page.getByTestId('update-banner')
    await expect(banner).toContainText('Shellport 99.0.0 tersedia')
    await expect(banner.getByRole('button', { name: 'Unduh' })).toBeVisible()
    // Mode manual tidak pernah mengunduh file update.
    expect(requested.some((u) => u.includes('.zip'))).toBe(false)

    // Banner bisa ditutup.
    await page.getByRole('button', { name: 'Tutup pemberitahuan pembaruan' }).click()
    await expect(banner).toBeHidden()
  } finally {
    await close()
  }
})

test('server update tidak bisa dihubungi → pesan ramah', async () => {
  const { page, close } = await launchApp({ SHELLPORT_UPDATE_FEED: 'http://127.0.0.1:9/' })
  try {
    await setupVault(page)
    await page.locator('aside nav').getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('button', { name: 'Cek pembaruan' }).click()
    await expect(page.getByTestId('update-status')).toContainText('Tidak bisa menghubungi')
  } finally {
    await close()
  }
})
