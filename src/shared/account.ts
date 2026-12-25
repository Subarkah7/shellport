import { z } from 'zod'
import { SyncTypeSchema } from './sync'

/**
 * Kontrak akun & server sync (docs/SYNC-PLAN.md › Kriptografi akun, M12). Server hanya menerima
 * turunan kunci (authKey, recoveryAuth) dan kunci terbungkus — tidak pernah password, AK, atau
 * recovery key.
 */

/** Batas bawah KDF yang diterima server (mencegah klien/penyerang menurunkan parameter). */
export const MIN_KDF = { memoryCost: 19 * 1024, timeCost: 2, parallelism: 1 } as const

export const KdfParamsSchema = z.object({
  name: z.literal('argon2id'),
  memoryCost: z
    .number()
    .int()
    .min(MIN_KDF.memoryCost)
    .max(1024 * 1024),
  timeCost: z.number().int().min(MIN_KDF.timeCost).max(20),
  parallelism: z.number().int().min(1).max(16)
})
export type KdfParams = z.infer<typeof KdfParamsSchema>

const b64 = (bytes: number): z.ZodString =>
  z
    .string()
    .regex(/^[A-Za-z0-9+/]+={0,2}$/)
    .refine((s) => Buffer.from(s, 'base64').length === bytes, `harus ${bytes} byte`)

export const Base64Key32 = b64(32)
export const Base64Salt16 = b64(16)
/** Kunci terbungkus AES-GCM: `v1:<iv>:<tag>:<cipher>`. */
export const WrappedKeySchema = z
  .string()
  .regex(/^v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/)
  .max(512)

export const EmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Email tidak valid')

export const DeviceInfoSchema = z.object({
  name: z.string().trim().min(1).max(100),
  platform: z.string().trim().min(1).max(50)
})
export type DeviceInfo = z.infer<typeof DeviceInfoSchema>

export const PreloginSchema = z.object({ email: EmailSchema })
export interface PreloginResponse {
  salt: string
  kdf: KdfParams
}

export const RegisterSchema = z.object({
  email: EmailSchema,
  salt: Base64Salt16,
  kdf: KdfParamsSchema,
  authKey: Base64Key32,
  /** AK dibungkus kunci dari password. */
  wrappedAk: WrappedKeySchema,
  /** AK dibungkus kunci dari recovery key. */
  wrappedAkRecovery: WrappedKeySchema,
  recoveryAuth: Base64Key32
})
export type RegisterInput = z.infer<typeof RegisterSchema>

export const VerifyEmailSchema = z.object({ token: z.string().min(16).max(128) })
export const ResendVerificationSchema = z.object({ email: EmailSchema })

export const LoginSchema = z.object({
  email: EmailSchema,
  authKey: Base64Key32,
  device: DeviceInfoSchema,
  /** Login ulang perangkat yang sama (mis. refresh token kedaluwarsa). */
  deviceId: z.string().uuid().optional(),
  /** Batas perangkat penuh: cabut perangkat ini dan pakai slotnya. */
  replaceDeviceId: z.string().uuid().optional()
})
export type LoginInput = z.infer<typeof LoginSchema>

export interface SessionTokens {
  accessToken: string
  /** Detik sampai access token kedaluwarsa. */
  expiresIn: number
  refreshToken: string
}

export interface LoginResponse extends SessionTokens {
  deviceId: string
  wrappedAk: string
  salt: string
  kdf: KdfParams
}

export const RefreshSchema = z.object({ refreshToken: z.string().min(16).max(128) })

export const RecoverStartSchema = z.object({ email: EmailSchema, recoveryAuth: Base64Key32 })
export interface RecoverStartResponse {
  wrappedAkRecovery: string
}
export const RecoverFinishSchema = z.object({
  email: EmailSchema,
  recoveryAuth: Base64Key32,
  salt: Base64Salt16,
  kdf: KdfParamsSchema,
  authKey: Base64Key32,
  wrappedAk: WrappedKeySchema
})
export type RecoverFinishInput = z.infer<typeof RecoverFinishSchema>

export const ChangePasswordSchema = z.object({
  currentAuthKey: Base64Key32,
  salt: Base64Salt16,
  kdf: KdfParamsSchema,
  authKey: Base64Key32,
  wrappedAk: WrappedKeySchema
})
export type ChangeAccountPasswordInput = z.infer<typeof ChangePasswordSchema>

export const DeleteAccountSchema = z.object({ authKey: Base64Key32 })

export const RenameDeviceSchema = z.object({ name: DeviceInfoSchema.shape.name })

export interface DeviceSummary {
  id: string
  name: string
  platform: string
  createdAt: number
  lastSeenAt: number | null
  current: boolean
}

export const SUBSCRIPTION_STATUSES = [
  'trialing',
  'active',
  'past_due',
  'canceled',
  'expired'
] as const
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number]

/** Batas per paket; null = tanpa batas. Hanya berlaku untuk data yang di-sync. */
export interface PlanLimits {
  maxDevices: number | null
  maxHosts: number | null
  maxKeys: number | null
  maxSnippets: number | null
  maxForwards: number | null
}

export interface Entitlements {
  plan: { code: string; name: string }
  status: SubscriptionStatus | 'none'
  syncEnabled: boolean
  trialEndsAt: number | null
  periodEndsAt: number | null
  limits: PlanLimits
  usage: { devices: number; hosts: number; keys: number; snippets: number; forwards: number }
}

export interface MeResponse {
  email: string
  emailVerified: boolean
  entitlements: Entitlements
}

/** Kode error API (body `{ error, message }`); `message` aman ditampilkan ke pengguna. */
export const API_ERRORS = [
  'invalid_request',
  'invalid_credentials',
  'email_unverified',
  'unauthorized',
  'device_revoked',
  'device_limit',
  'sync_not_enabled',
  'conflict',
  'rate_limited',
  'not_found',
  'internal'
] as const
export type ApiErrorCode = (typeof API_ERRORS)[number]

export interface ApiError {
  error: ApiErrorCode
  message: string
}

/** Record yang ditolak server walau baseRev cocok (mis. melewati batas paket). */
export const PushRejectionSchema = z.object({
  type: SyncTypeSchema,
  id: z.string(),
  reason: z.enum(['limit_exceeded'])
})
