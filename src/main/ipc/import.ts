import { BrowserWindow, dialog } from 'electron'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { z } from 'zod'
import { IpcChannels } from '../../shared/channels'
import {
  ImportCommitSchema,
  ImportPickSchema,
  ImportPreviewSchema,
  type ImportPreview,
  type ImportSummary
} from '../../shared/import'
import type { Result } from '../../shared/ipc'
import type { FsResult } from '../../shared/sftp'
import { ImportError, type ImportService } from '../import/import-service'
import type { Vault } from '../vault/vault'
import { handle } from './handle'

function attempt<T>(fn: () => T): FsResult<T> {
  try {
    return { ok: true, value: fn() }
  } catch (e) {
    if (e instanceof ImportError) return { ok: false, error: e.message }
    throw e
  }
}

export function registerImportIpc(svc: ImportService, vault: Vault): void {
  const opts = { guard: () => vault.isUnlocked() }

  handle(
    IpcChannels.importPick,
    ImportPickSchema,
    async ({ kind }, event): Promise<string | null> => {
      // Test E2E tidak bisa mengklik dialog native.
      const testFile = process.env['SHELLPORT_TEST_IMPORT_FILE']
      if (testFile) return testFile
      const win = BrowserWindow.fromWebContents(event.sender)
      const options: Electron.OpenDialogOptions = {
        title: kind === 'csv' ? 'Pilih file CSV' : 'Pilih file SSH config',
        defaultPath: kind === 'csv' ? homedir() : join(homedir(), '.ssh'),
        properties: ['openFile', 'showHiddenFiles'],
        filters: kind === 'csv' ? [{ name: 'CSV', extensions: ['csv', 'txt'] }] : undefined
      }
      const res = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options)
      return res.canceled ? null : (res.filePaths[0] ?? null)
    },
    opts
  )

  handle(
    IpcChannels.importSshConfig,
    ImportPreviewSchema,
    ({ path }): FsResult<ImportPreview> =>
      attempt(() => svc.previewSshConfig(path ?? process.env['SHELLPORT_SSH_CONFIG'] ?? undefined)),
    opts
  )

  handle(
    IpcChannels.importCsv,
    z.object({ path: z.string().min(1).max(4096) }),
    ({ path }): FsResult<ImportPreview> => attempt(() => svc.previewCsv(path)),
    opts
  )

  handle(
    IpcChannels.importCommit,
    ImportCommitSchema,
    (input): Result<ImportSummary> => attempt(() => svc.commit(input)),
    opts
  )
}
