import { expect, test } from '@playwright/test'
import {
  MASTER,
  acceptHostKeyIfAsked,
  addHost,
  clickMenu,
  launchApp,
  searchTerminal,
  setupVault,
  sshServerUp,
  type Launched
} from './app'

let l: Launched

test.beforeAll(async () => {
  if (!(await sshServerUp()))
    throw new Error('Server uji SSH tidak jalan. Jalankan: npm run test:ssh:up')
})
test.beforeEach(async () => {
  l = await launchApp()
})
test.afterEach(async () => {
  await l.close()
})

test('onboarding → tambah host → connect → jalankan perintah', async () => {
  const { app, page } = l
  await setupVault(page)
  await expect(page.getByText('Belum ada host. Tambahkan server pertamamu.')).toBeVisible()

  await addHost(page, 'docker-e2e')
  const host = page.locator('[data-host-id]', { hasText: 'docker-e2e' })
  await expect(host).toContainText('shellport@127.0.0.1:2222')

  await host.dblclick()
  await acceptHostKeyIfAsked(page)
  const tab = page.locator('[data-tab-id]', { hasText: 'docker-e2e' })
  await expect(tab).toHaveAttribute('data-status', 'connected')

  // Ketik perintah di terminal; "42-hello" hanya muncul di OUTPUT (input berisi $((6*7))).
  await page.locator('[data-pane-id] textarea').first().focus()
  await page.keyboard.type('echo $((6*7))-hello')
  await page.keyboard.press('Enter')
  await expect.poll(() => searchTerminal(app, page, '42-hello')).toBe('1/1')
})

test('vault: password salah ditolak, lock & unlock bekerja', async () => {
  const { page } = l
  await setupVault(page)
  await page.getByRole('button', { name: 'Lock now' }).click()
  await expect(page.getByRole('heading', { name: 'Vault terkunci' })).toBeVisible()

  await page.getByLabel('Master password').fill('bukan-password-ini')
  await page.getByRole('button', { name: 'Buka vault' }).click()
  await expect(page.getByRole('alert')).toHaveText('Master password salah.')

  await page.getByLabel('Master password').fill(MASTER)
  await page.getByRole('button', { name: 'Buka vault' }).click()
  await expect(page.getByRole('button', { name: 'Lock now' })).toBeVisible()
})

test('SFTP: buka dari menu host dan lihat isi folder remote', async () => {
  const { page } = l
  await setupVault(page)
  await addHost(page, 'sftp-e2e')
  await page.locator('[data-host-id]', { hasText: 'sftp-e2e' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open SFTP' }).click()
  await acceptHostKeyIfAsked(page)
  await expect(page.locator('[data-sftp-status]')).toHaveAttribute('data-sftp-status', 'connected')
  await expect(page.getByLabel('Path remote')).toHaveValue('/config')
  await expect(
    page.locator('[data-testid=entries-remote] [data-entry-name="ssh_host_keys"]')
  ).toBeVisible()
})

test('snippet dengan variabel lewat command palette', async () => {
  const { app, page } = l
  await setupVault(page)
  await addHost(page, 'snip-e2e')
  await page.locator('[data-host-id]', { hasText: 'snip-e2e' }).dblclick()
  await acceptHostKeyIfAsked(page)
  await expect(page.locator('[data-tab-id]')).toHaveAttribute('data-status', 'connected')

  // Buat snippet di halaman Snippets.
  await page.getByRole('tab', { name: 'Hosts' }).click()
  await page.locator('aside nav').getByRole('button', { name: 'Snippets' }).click()
  await page.getByRole('button', { name: 'Snippet baru' }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Label').fill('Sapa')
  await dialog.getByLabel('Perintah').fill('echo "sapa-{{nama}}-$((1+1))"')
  await dialog.getByRole('button', { name: 'Simpan' }).click()

  // Jalankan lewat command palette.
  await clickMenu(app, 'Command palette')
  await page.getByLabel('Cari perintah').fill('sapa')
  await page.getByLabel('Cari perintah').press('Enter')
  await page.getByLabel('nama').fill('dunia')
  await expect(page.getByTestId('snippet-preview')).toHaveText('echo "sapa-dunia-$((1+1))"')
  await page.getByRole('button', { name: 'Jalankan' }).click()
  await expect.poll(() => searchTerminal(app, page, 'sapa-dunia-2')).toBe('1/1')
})
