import { randomUUID } from 'node:crypto'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { app, BrowserWindow, dialog } from 'electron'
import { z } from 'zod'
import { IpcChannels } from '../../shared/channels'
import type { Result } from '../../shared/ipc'
import {
  EXPORT_EXTENSION,
  ExportVaultSchema,
  ImportVaultApplySchema,
  ImportVaultReadSchema,
  type VaultExportResult,
  type VaultImportPick,
  type VaultImportPreview
} from '../../shared/vault-transfer'
import type { Db } from '../db/client'
import { logInfo } from '../log'
import {
  TransferError,
  applyImport,
  collectPayload,
  decryptExport,
  encryptExport,
  planImport,
  type ExportPayload
} from '../vault/transfer'
import type { Vault } from '../vault/vault'
import { handle } from './handle'

const MAX_IMPORT_BYTES = 50 * 1024 * 1024
const TTL_MS = 5 * 60_000

/** File yang dipilih (belum didekripsi) dan payload yang sudah didekripsi menunggu konfirmasi. */
const files = new Map<
  string,
  { name: string; text: string; timer: ReturnType<typeof setTimeout> }
>()
const pending = new Map<string, { payload: ExportPayload; timer: ReturnType<typeof setTimeout> }>()

/** Buang semua data sementara (dipanggil saat vault terkunci). */
export function clearVaultTransfer(): void {
  for (const f of files.values()) clearTimeout(f.timer)
  for (const p of pending.values()) clearTimeout(p.timer)
  files.clear()
  pending.clear()
}

function windowOf(sender: Electron.WebContents): BrowserWindow | undefined {
  return BrowserWindow.fromWebContents(sender) ?? undefined
}

export function registerVaultTransferIpc(db: Db, vault: Vault): void {
  const opts = { guard: () => vault.isUnlocked() }

  handle(
    IpcChannels.vaultExport,
    ExportVaultSchema,
    async ({ password, includeSettings }, event): Promise<VaultExportResult> => {
      const date = new Date().toISOString().slice(0, 10)
      const defaultPath = join(app.getPath('documents'), `shellport-${date}.${EXPORT_EXTENSION}`)
      let path = process.env['SHELLPORT_TEST_EXPORT_FILE']
      if (!path) {
        const win = windowOf(event.sender)
        const options: Electron.SaveDialogOptions = {
          title: 'Simpan export vault',
          defaultPath,
          filters: [{ name: 'Shellport export', extensions: [EXPORT_EXTENSION] }]
        }
        const res = win
          ? await dialog.showSaveDialog(win, options)
          : await dialog.showSaveDialog(options)
        if (res.canceled || !res.filePath) return { ok: false, canceled: true, error: '' }
        path = res.filePath
      }
      const text = await encryptExport(
        collectPayload(db, vault, app.getVersion(), includeSettings),
        password
      )
      // Hanya pemilik yang boleh membaca (meski isinya terenkripsi).
      await writeFile(path, text, { mode: 0o600 })
      logInfo('vault', `export ${text.length} bytes`)
      return { ok: true, value: { path, bytes: Buffer.byteLength(text) } }
    },
    opts
  )

  handle(
    IpcChannels.vaultImportPick,
    z.undefined(),
    async (_input, event): Promise<VaultImportPick> => {
      let path = process.env['SHELLPORT_TEST_VAULT_FILE']
      if (!path) {
        const win = windowOf(event.sender)
        const options: Electron.OpenDialogOptions = {
          title: 'Pilih file export Shellport',
          defaultPath: app.getPath('documents'),
          properties: ['openFile'],
          filters: [{ name: 'Shellport export', extensions: [EXPORT_EXTENSION] }]
        }
        const res = win
          ? await dialog.showOpenDialog(win, options)
          : await dialog.showOpenDialog(options)
        if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true }
        path = res.filePaths[0]
      }
      try {
        if ((await stat(path)).size > MAX_IMPORT_BYTES)
          return { ok: false, error: 'File terlalu besar' }
        const text = await readFile(path, 'utf8')
        const fileToken = randomUUID()
        files.set(fileToken, {
          name: basename(path),
          text,
          timer: setTimeout(() => files.delete(fileToken), TTL_MS)
        })
        return { ok: true, value: { fileToken, fileName: basename(path) } }
      } catch {
        return { ok: false, error: 'File tidak bisa dibaca' }
      }
    },
    opts
  )

  handle(
    IpcChannels.vaultImportRead,
    ImportVaultReadSchema,
    async ({ fileToken, password }): Promise<Result<VaultImportPreview>> => {
      const file = files.get(fileToken)
      if (!file) return { ok: false, error: 'File sudah kedaluwarsa, pilih ulang' }
      let payload: ExportPayload
      try {
        payload = await decryptExport(file.text, password)
      } catch (e) {
        if (e instanceof TransferError) return { ok: false, error: e.message }
        throw e
      }
      const plan = planImport(db, payload)
      const token = randomUUID()
      pending.set(token, { payload, timer: setTimeout(() => pending.delete(token), TTL_MS) })
      return {
        ok: true,
        value: {
          token,
          fileName: file.name,
          exportedAt: payload.exportedAt,
          appVersion: payload.app.version,
          hasSettings: payload.data.settings !== null,
          counts: plan.counts,
          notes: plan.notes
        }
      }
    },
    opts
  )

  handle(
    IpcChannels.vaultImportApply,
    ImportVaultApplySchema,
    ({ token, applySettings }): Result<VaultImportPreview['counts']> => {
      const p = pending.get(token)
      if (!p) return { ok: false, error: 'Preview kedaluwarsa, baca ulang file' }
      const plan = applyImport(db, vault, p.payload, applySettings)
      clearTimeout(p.timer)
      pending.delete(token)
      logInfo('vault', 'import applied')
      return { ok: true, value: plan.counts }
    },
    opts
  )
}
