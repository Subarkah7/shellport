import { z } from 'zod'

export const FORWARD_TYPES = ['local', 'remote', 'dynamic'] as const
export type ForwardType = (typeof FORWARD_TYPES)[number]

export type ForwardState = 'stopped' | 'starting' | 'active' | 'error'

export interface ForwardStatus {
  state: ForwardState
  /** Pesan error yang aman ditampilkan. */
  message?: string
  /** Koneksi TCP yang sedang terbuka lewat tunnel. */
  connections: number
}

export interface ForwardSummary {
  id: string
  hostId: string
  hostLabel: string
  label: string
  type: ForwardType
  bindAddress: string
  bindPort: number
  destHost: string | null
  destPort: number | null
  status: ForwardStatus
}

const port = z.number().int().min(1).max(65535)
const address = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .regex(/^\[?[A-Za-z0-9._:%-]+\]?$/, 'Alamat tidak valid')

export const ForwardInputSchema = z
  .object({
    id: z.string().uuid().optional(),
    hostId: z.string().uuid({ message: 'Pilih host' }),
    label: z.string().trim().min(1, 'Label wajib diisi').max(100),
    type: z.enum(FORWARD_TYPES),
    bindAddress: address.default('127.0.0.1'),
    bindPort: port,
    destHost: address.nullable().default(null),
    destPort: port.nullable().default(null)
  })
  .refine((f) => f.type === 'dynamic' || (f.destHost && f.destPort), {
    message: 'Host dan port tujuan wajib diisi',
    path: ['destHost']
  })
export type ForwardInput = z.input<typeof ForwardInputSchema>

export const ForwardStartSchema = z.object({
  id: z.string().uuid(),
  password: z.string().max(4096).optional()
})

/** Alamat yang hanya bisa diakses dari komputer ini. Selain ini butuh konfirmasi pengguna. */
export function isLoopback(address: string): boolean {
  const a = address.replace(/^\[|\]$/g, '').toLowerCase()
  return a === 'localhost' || a === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(a)
}

/** Ringkasan satu baris, mis. "127.0.0.1:8080 → db.internal:5432". */
export function describeForward(
  f: Pick<ForwardSummary, 'type' | 'bindAddress' | 'bindPort' | 'destHost' | 'destPort'>
): string {
  const bind = `${f.bindAddress}:${f.bindPort}`
  const dest = `${f.destHost}:${f.destPort}`
  switch (f.type) {
    case 'local':
      return `${bind} → ${dest}`
    case 'remote':
      return `server ${bind} → ${dest}`
    case 'dynamic':
      return `SOCKS5 ${bind}`
  }
}
