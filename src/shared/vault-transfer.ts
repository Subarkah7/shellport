import { z } from 'zod'

/** Nama format & versi file export. Sync di masa depan memakai payload yang sama. */
export const EXPORT_FORMAT = 'shellport-vault-export'
export const EXPORT_VERSION = 1
export const EXPORT_EXTENSION = 'shellport'

export const EXPORT_PASSWORD_MIN = 8

export const ExportVaultSchema = z.object({
  password: z.string().min(EXPORT_PASSWORD_MIN).max(1024),
  includeSettings: z.boolean().default(true)
})
export type ExportVaultInput = z.input<typeof ExportVaultSchema>

export const ImportVaultReadSchema = z.object({
  fileToken: z.string().uuid(),
  password: z.string().min(1).max(1024)
})
export const ImportVaultApplySchema = z.object({
  token: z.string().uuid(),
  applySettings: z.boolean().default(false)
})

export interface EntityCounts {
  /** Belum ada di perangkat ini. */
  added: number
  /** Id sama sudah ada → diperbarui dari file. */
  updated: number
  /** Dilewati (mis. key dengan fingerprint sama, host key tepercaya lokal berbeda). */
  skipped: number
}

export interface VaultImportPreview {
  token: string
  fileName: string
  exportedAt: number
  appVersion: string
  hasSettings: boolean
  counts: Record<'groups' | 'keys' | 'hosts' | 'knownHosts' | 'forwards' | 'snippets', EntityCounts>
  notes: string[]
}

export type VaultExportResult =
  | { ok: true; value: { path: string; bytes: number } }
  | { ok: false; error: string; canceled?: boolean }

export type VaultImportPick =
  | { ok: true; value: { fileToken: string; fileName: string } }
  | { ok: false; canceled: true }
  | { ok: false; canceled?: false; error: string }
