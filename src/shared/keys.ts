import { z } from 'zod'

/** Metadata key yang aman dikirim ke renderer (tanpa private key / passphrase). */
export interface KeySummary {
  id: string
  label: string
  /** 'ed25519' | 'rsa-4096' | 'ecdsa-p256' | ... */
  type: string
  fingerprint: string
  /** Public key format OpenSSH, siap disalin ke authorized_keys. */
  publicKey: string
  hasPassphrase: boolean
  hostCount: number
  createdAt: number
}

export type KeyImportErrorCode =
  'needs_passphrase' | 'bad_passphrase' | 'unsupported' | 'public_key' | 'duplicate' | 'invalid'

export type KeyImportResult =
  { ok: true; value: KeySummary } | { ok: false; code: KeyImportErrorCode; error: string }

export type PickKeyFileResult =
  | { ok: true; token: string; fileName: string; encrypted: boolean }
  | { ok: false; canceled: true }
  | { ok: false; canceled: false; error: string }

const id = z.string().uuid()
const label = z.string().trim().min(1, 'Label wajib diisi').max(100)

export const ImportKeySchema = z.object({
  label,
  source: z.discriminatedUnion('kind', [
    /** File yang dipilih lewat dialog di main (isi file tidak pernah lewat renderer). */
    z.object({ kind: z.literal('file'), token: id }),
    /** Teks yang di-paste pengguna. */
    z.object({
      kind: z.literal('text'),
      text: z
        .string()
        .min(1)
        .max(64 * 1024)
    })
  ]),
  passphrase: z.string().max(1024).optional()
})
export type ImportKeyInput = z.infer<typeof ImportKeySchema>

export const GenerateKeySchema = z.object({
  label,
  type: z.enum(['ed25519', 'rsa'])
})
export type GenerateKeyInput = z.infer<typeof GenerateKeySchema>

export const RenameKeySchema = z.object({ id, label })

export interface KeyUsage {
  id: string
  label: string
}
