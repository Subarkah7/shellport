import { z } from 'zod'

/** Konfigurasi dari environment (lihat .env.example). */
const ConfigSchema = z.object({
  DATABASE_URL: z.string().url(),
  /** Rahasia server ≥ 32 karakter (salt palsu prelogin). Jangan pernah diganti setelah produksi. */
  SERVER_SECRET: z.string().min(32),
  PUBLIC_URL: z.string().url().default('http://localhost:8080'),
  PORT: z.coerce.number().int().default(8080),
  HOST: z.string().default('0.0.0.0'),
  /** smtp://user:pass@host:587 — kosong = email ditulis ke log (khusus pengembangan). */
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().default('Shellport <no-reply@localhost>'),
  TRUST_PROXY: z.coerce.boolean().default(false),
  /** Paket yang dipakai untuk trial otomatis. */
  TRIAL_PLAN: z.string().default('pro'),
  LOG_LEVEL: z.string().default('info')
})
export type Config = z.infer<typeof ConfigSchema>

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = ConfigSchema.safeParse(env)
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join('.')).join(', ')
    throw new Error(`Konfigurasi tidak valid: ${fields}`)
  }
  return parsed.data
}
