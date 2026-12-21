import { z } from 'zod'
import type { ForwardType } from './forwards'
import type { AuthType } from './hosts'

export type ImportSource = 'ssh-config' | 'csv'

/** Contoh CSV yang bisa disalin pengguna (kolom: label, hostname, port, username, group, tags). */
export const CSV_TEMPLATE =
  'label,hostname,port,username,group,tags\nweb-prod-1,10.0.0.5,22,deploy,Production,"web prod"\n'

export type ImportKeyStatus = 'ok' | 'encrypted' | 'missing' | 'unsupported'

export interface ImportCandidate {
  /** Id lokal di dalam preview. */
  id: string
  /** 'jump' = host tambahan dari ProxyJump yang bukan alias di config. */
  origin: 'config' | 'jump' | 'csv'
  label: string
  hostname: string
  port: number
  username: string
  authType: AuthType
  key: {
    path: string
    status: ImportKeyStatus
    fingerprint?: string
    /** Label key yang sama di Keychain (dipakai ulang, tidak diimpor lagi). */
    existingLabel?: string
  } | null
  jumpCandidateId: string | null
  jumpLabel: string | null
  groupName: string | null
  tags: string[]
  forwards: {
    type: ForwardType
    bindAddress: string
    bindPort: number
    destHost: string | null
    destPort: number | null
  }[]
  /** Label host tersimpan yang sama (hostname, port, username). */
  duplicateOf: string | null
  warnings: string[]
}

export interface ImportPreview {
  token: string
  source: ImportSource
  path: string
  candidates: ImportCandidate[]
  warnings: string[]
}

export interface ImportSummary {
  hosts: number
  keysImported: number
  keysReused: number
  forwards: number
  groups: number
  notes: string[]
}

const id = z.string().uuid()

export const ImportPreviewSchema = z.object({
  /** Kosong = ~/.ssh/config (untuk ssh-config). */
  path: z.string().min(1).max(4096).optional()
})

export const ImportCommitSchema = z.object({
  token: id,
  selected: z.array(z.string().min(1).max(200)).max(5000),
  /** Passphrase per kandidat (hanya untuk key terenkripsi). */
  passphrases: z.record(z.string(), z.string().max(1024)).default({}),
  /** Masukkan host hasil ssh-config ke grup ini (dibuat bila belum ada). */
  groupName: z.string().trim().max(60).nullable().default(null)
})
export type ImportCommitInput = z.input<typeof ImportCommitSchema>

export const ImportPickSchema = z.object({ kind: z.enum(['ssh-config', 'csv']) })
