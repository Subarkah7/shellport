import rateLimit from '@fastify/rate-limit'
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify'
import { and, eq } from 'drizzle-orm'
import type { z } from 'zod'
import type { ApiError, ApiErrorCode } from '../../src/shared/account'
import type { Config } from './config'
import { tokenHash } from './crypto'
import type { Db } from './db/client'
import { devices, sessions } from './db/schema'
import type { Mailer } from './mailer'
import { registerAuthRoutes } from './routes/auth'
import { registerDeviceRoutes } from './routes/devices'
import { registerMeRoutes } from './routes/me'
import { registerSyncRoutes } from './routes/sync'

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly extra: Record<string, unknown> = {}
  ) {
    super(message)
  }
}

export function parse<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const r = schema.safeParse(value)
  if (!r.success) throw new HttpError(400, 'invalid_request', 'Permintaan tidak valid.')
  return r.data
}

export interface AuthContext {
  userId: string
  deviceId: string
  sessionId: string
}

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthContext | null
  }
}

export interface AppDeps {
  db: Db
  config: Pick<Config, 'SERVER_SECRET' | 'PUBLIC_URL' | 'TRIAL_PLAN' | 'TRUST_PROXY'>
  mailer: Mailer
  now?: () => Date
  /** false = tanpa rate limit (test). */
  rateLimit?: { max: number; timeWindow: number } | false
  logger?: boolean | { level: string }
}

export interface Ctx {
  db: Db
  config: AppDeps['config']
  mailer: Mailer
  now: () => Date
  /** preHandler: wajib access token valid dari perangkat yang belum dicabut. */
  authenticate: (req: FastifyRequest) => Promise<void>
  /** Konfigurasi rate limit untuk rute auth. */
  authRateLimit: Record<string, unknown>
}

export const ACCESS_TTL_S = 15 * 60
export const REFRESH_TTL_MS = 60 * 24 * 60 * 60 * 1000
const SEEN_THROTTLE_MS = 5 * 60 * 1000

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      deps.logger === undefined || deps.logger === false
        ? false
        : {
            ...(typeof deps.logger === 'object' ? deps.logger : {}),
            // Header Authorization & body tidak pernah dicatat.
            redact: ['req.headers.authorization', 'req.headers.cookie']
          },
    trustProxy: deps.config.TRUST_PROXY,
    bodyLimit: 16 * 1024 * 1024
  })
  const now = deps.now ?? (() => new Date())
  app.decorateRequest('auth', null)

  if (deps.rateLimit !== false) {
    await app.register(rateLimit, { global: false })
  }
  const rl =
    deps.rateLimit === false ? undefined : (deps.rateLimit ?? { max: 20, timeWindow: 60_000 })

  app.setErrorHandler((err: unknown, _req, reply: FastifyReply) => {
    if (err instanceof HttpError) {
      const body: ApiError & Record<string, unknown> = {
        error: err.code,
        message: err.message,
        ...err.extra
      }
      return reply.status(err.status).send(body)
    }
    const status = (err as { statusCode?: number }).statusCode
    if (status === 429) {
      return reply
        .status(429)
        .send({ error: 'rate_limited', message: 'Terlalu banyak percobaan. Coba lagi nanti.' })
    }
    if (status && status >= 400 && status < 500) {
      return reply
        .status(status)
        .send({ error: 'invalid_request', message: 'Permintaan tidak valid.' })
    }
    app.log.error({ err }, 'unhandled error')
    return reply.status(500).send({ error: 'internal', message: 'Terjadi kesalahan internal.' })
  })

  const authenticate = async (req: FastifyRequest): Promise<void> => {
    const header = req.headers.authorization ?? ''
    const m = /^Bearer ([A-Za-z0-9_-]{20,128})$/.exec(header)
    if (!m) throw new HttpError(401, 'unauthorized', 'Silakan masuk lagi.')
    const row = (
      await deps.db
        .select({ session: sessions, device: devices })
        .from(sessions)
        .innerJoin(devices, eq(devices.id, sessions.deviceId))
        .where(eq(sessions.accessHash, tokenHash(m[1]!)))
    )[0]
    if (!row) throw new HttpError(401, 'unauthorized', 'Silakan masuk lagi.')
    if (row.device.revokedAt) {
      throw new HttpError(401, 'device_revoked', 'Akses perangkat ini sudah dicabut.')
    }
    const t = now()
    if (row.session.accessExpiresAt <= t)
      throw new HttpError(401, 'unauthorized', 'Sesi kedaluwarsa.')
    if (
      !row.device.lastSeenAt ||
      t.getTime() - row.device.lastSeenAt.getTime() > SEEN_THROTTLE_MS
    ) {
      await deps.db
        .update(devices)
        .set({ lastSeenAt: t })
        .where(and(eq(devices.id, row.device.id)))
    }
    req.auth = { userId: row.device.userId, deviceId: row.device.id, sessionId: row.session.id }
  }

  const ctx: Ctx = {
    db: deps.db,
    config: deps.config,
    mailer: deps.mailer,
    now,
    authenticate,
    authRateLimit: rl ? { rateLimit: rl } : {}
  }

  app.get('/health', async () => ({ ok: true }))
  registerAuthRoutes(app, ctx)
  registerDeviceRoutes(app, ctx)
  registerSyncRoutes(app, ctx)
  registerMeRoutes(app, ctx)
  return app
}

export function requireAuth(req: FastifyRequest): AuthContext {
  if (!req.auth) throw new HttpError(401, 'unauthorized', 'Silakan masuk lagi.')
  return req.auth
}
