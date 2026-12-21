import { z } from 'zod'

export const AUTH_TYPES = ['password', 'key', 'agent'] as const
export type AuthType = (typeof AUTH_TYPES)[number]

export const HOST_COLORS = [
  '#ef4444',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#14b8a6',
  '#3b82f6',
  '#8b5cf6',
  '#ec4899'
] as const

const id = z.string().uuid()
const color = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .nullable()

/** Hostname, IPv4, atau IPv6 (dengan/tanpa kurung siku). Tanpa spasi/skema/path. */
const hostname = z
  .string()
  .trim()
  .min(1, 'Hostname wajib diisi')
  .max(255)
  .regex(/^\[?[A-Za-z0-9._:%-]+\]?$/, 'Hostname/IP tidak valid')

export const TagsSchema = z
  .array(z.string().trim().toLowerCase().min(1).max(32))
  .max(20)
  .transform((tags) => [...new Set(tags)])

/**
 * Input dari form host.
 * `password`: undefined = tidak diubah, '' = hapus, string = set baru.
 */
export const HostInputSchema = z
  .object({
    id: id.optional(),
    label: z.string().trim().min(1, 'Label wajib diisi').max(100),
    hostname,
    port: z.number().int().min(1).max(65535).default(22),
    username: z.string().trim().min(1, 'Username wajib diisi').max(100),
    authType: z.enum(AUTH_TYPES),
    password: z.string().max(4096).optional(),
    keyId: id.nullable().default(null),
    jumpHostId: id.nullable().default(null),
    groupId: id.nullable().default(null),
    tags: TagsSchema.default([]),
    color: color.default(null)
  })
  .refine((h) => !h.id || h.id !== h.jumpHostId, {
    message: 'Host tidak bisa menjadi jump host untuk dirinya sendiri',
    path: ['jumpHostId']
  })
export type HostInput = z.input<typeof HostInputSchema>

/** Host seperti yang dilihat renderer: tanpa rahasia. */
export interface HostSummary {
  id: string
  groupId: string | null
  label: string
  hostname: string
  port: number
  username: string
  authType: AuthType
  hasPassword: boolean
  keyId: string | null
  jumpHostId: string | null
  tags: string[]
  color: string | null
  lastConnectedAt: number | null
  createdAt: number
  updatedAt: number
}

export const IdSchema = z.object({ id })
export const MoveHostSchema = z.object({ id, groupId: id.nullable() })

export interface GroupSummary {
  id: string
  name: string
  sortOrder: number
  color: string | null
  hostCount: number
}

export const GroupCreateSchema = z.object({
  name: z.string().trim().min(1).max(60),
  color: color.default(null)
})
export const GroupRenameSchema = z.object({ id, name: z.string().trim().min(1).max(60) })

/** Metadata key untuk dropdown host (tanpa private key/passphrase). */
export interface KeySummary {
  id: string
  label: string
  type: string
  fingerprint: string
}

/**
 * Pencarian host berdasarkan label, hostname, username, dan tag.
 * Semua kata di query harus cocok (AND), tidak peka huruf besar/kecil.
 */
export function searchHosts<
  T extends Pick<HostSummary, 'label' | 'hostname' | 'username' | 'tags'>
>(hosts: readonly T[], query: string): T[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return [...hosts]
  return hosts.filter((h) => {
    const haystack = `${h.label}\n${h.hostname}\n${h.username}\n${h.tags.join('\n')}`.toLowerCase()
    return terms.every((t) => haystack.includes(t))
  })
}

/** Ubah teks "web, prod  db" menjadi daftar tag. */
export function parseTags(input: string): string[] {
  return [
    ...new Set(
      input
        .split(/[,\s]+/)
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean)
    )
  ]
}
