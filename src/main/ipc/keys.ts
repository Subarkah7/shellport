import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { homedir } from 'node:os'
import { BrowserWindow, dialog } from 'electron'
import { z } from 'zod'
import { IdSchema } from '../../shared/hosts'
import { IpcChannels } from '../../shared/ipc'
import {
  GenerateKeySchema,
  ImportKeySchema,
  RenameKeySchema,
  type KeyImportResult,
  type PickKeyFileResult
} from '../../shared/keys'
import type { KeysRepo } from '../keys/keys-repo'
import { KeyImportError, needsPassphrase } from '../keys/parse'
import type { Vault } from '../vault/vault'
import { handle } from './handle'

const FILE_TOKEN_TTL_MS = 10 * 60_000
const MAX_KEY_FILE_BYTES = 64 * 1024

/**
 * Isi file key yang dipilih lewat dialog disimpan sementara di main dan dirujuk dengan token,
 * sehingga private key dari file tidak pernah melewati renderer.
 */
const pickedFiles = new Map<string, { text: string; timer: ReturnType<typeof setTimeout> }>()

function forgetFile(token: string): void {
  const f = pickedFiles.get(token)
  if (!f) return
  clearTimeout(f.timer)
  pickedFiles.delete(token)
}

export function clearPickedKeyFiles(): void {
  for (const token of [...pickedFiles.keys()]) forgetFile(token)
}

export function registerKeysIpc(repo: KeysRepo, vault: Vault): void {
  const opts = { guard: () => vault.isUnlocked() }

  handle(IpcChannels.keysList, z.undefined(), () => repo.list(), opts)

  handle(
    IpcChannels.keysPickFile,
    z.undefined(),
    async (_input, event): Promise<PickKeyFileResult> => {
      const win = BrowserWindow.fromWebContents(event.sender)
      const dialogOpts: Electron.OpenDialogOptions = {
        title: 'Pilih private key',
        defaultPath: join(homedir(), '.ssh'),
        properties: ['openFile', 'showHiddenFiles']
      }
      // Test E2E tidak bisa mengklik dialog native: env ini mengganti hasil dialog.
      const testFile = process.env['SHELLPORT_TEST_KEY_FILE']
      const res = testFile
        ? { canceled: false, filePaths: [testFile] }
        : win
          ? await dialog.showOpenDialog(win, dialogOpts)
          : await dialog.showOpenDialog(dialogOpts)
      const path = res.filePaths[0]
      if (res.canceled || !path) return { ok: false, canceled: true }
      try {
        if ((await stat(path)).size > MAX_KEY_FILE_BYTES) {
          return { ok: false, canceled: false, error: 'File terlalu besar untuk sebuah key' }
        }
        const text = await readFile(path, 'utf8')
        const token = randomUUID()
        pickedFiles.set(token, {
          text,
          timer: setTimeout(() => forgetFile(token), FILE_TOKEN_TTL_MS)
        })
        return { ok: true, token, fileName: basename(path), encrypted: needsPassphrase(text) }
      } catch {
        return { ok: false, canceled: false, error: 'File tidak bisa dibaca' }
      }
    },
    opts
  )

  handle(
    IpcChannels.keysImport,
    z.unknown(),
    (raw): KeyImportResult => {
      const parsed = ImportKeySchema.safeParse(raw)
      if (!parsed.success) {
        return {
          ok: false,
          code: 'invalid',
          error: parsed.error.issues[0]?.message ?? 'Input tidak valid'
        }
      }
      const { label, source, passphrase } = parsed.data
      let text: string
      if (source.kind === 'file') {
        const file = pickedFiles.get(source.token)
        if (!file)
          return { ok: false, code: 'invalid', error: 'File sudah kedaluwarsa, pilih ulang' }
        text = file.text
      } else {
        text = source.text
      }
      try {
        const key = repo.import(label, text, passphrase)
        if (source.kind === 'file') forgetFile(source.token)
        return { ok: true, value: key }
      } catch (e) {
        if (e instanceof KeyImportError) return { ok: false, code: e.code, error: e.message }
        throw e
      }
    },
    opts
  )

  handle(
    IpcChannels.keysGenerate,
    GenerateKeySchema,
    ({ label, type }) => repo.generate(label, type),
    opts
  )
  handle(IpcChannels.keysRename, RenameKeySchema, ({ id, label }) => repo.rename(id, label), opts)
  handle(IpcChannels.keysUsage, IdSchema, ({ id }) => repo.usage(id), opts)
  handle(IpcChannels.keysDelete, IdSchema, ({ id }) => repo.delete(id), opts)
}
