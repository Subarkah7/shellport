import { z } from 'zod'

export const SESSION_STATUSES = ['connecting', 'connected', 'disconnected', 'error'] as const
export type SessionStatusKind = (typeof SESSION_STATUSES)[number]

export interface SessionStatus {
  status: SessionStatusKind
  /** Pesan yang aman ditampilkan (tanpa rahasia) saat status 'error' / 'disconnected'. */
  message?: string
  /**
   * true jika koneksi yang sudah tersambung putus tak terduga (jaringan, server restart) —
   * layak di-reconnect otomatis. false untuk `exit`, gagal auth, host key ditolak, dll.
   */
  reconnectable?: boolean
}

const id = z.string().uuid()
const dim = z.number().int().min(1).max(1000)

export const OpenSessionSchema = z.object({
  /** Dibuat oleh renderer agar bisa berlangganan event sebelum koneksi dimulai. */
  sessionId: id,
  hostId: id,
  /** Password sekali pakai yang diketik pengguna (tidak disimpan). */
  password: z.string().max(4096).optional(),
  cols: dim,
  rows: dim
})
export type OpenSessionInput = z.infer<typeof OpenSessionSchema>

export const ResizeSessionSchema = z.object({ sessionId: id, cols: dim, rows: dim })
export const CloseSessionSchema = z.object({ sessionId: id })

/** Batas ukuran satu kali tulis dari renderer (mis. paste besar). */
export const MAX_WRITE_LENGTH = 1024 * 1024

export type HostKeyCheck = 'new' | 'changed'

export interface HostKeyPrompt {
  requestId: string
  sessionId: string
  hostname: string
  port: number
  keyType: string
  fingerprint: string
  check: HostKeyCheck
  /** Fingerprint lama bila `check === 'changed'`. */
  previousFingerprint?: string
}

export const HostKeyResponseSchema = z.object({ requestId: id, accept: z.boolean() })
