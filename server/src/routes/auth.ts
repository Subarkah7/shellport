import { and, eq, isNull, ne } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import {
  ChangePasswordSchema,
  LoginSchema,
  PreloginSchema,
  RecoverFinishSchema,
  RecoverStartSchema,
  RefreshSchema,
  RegisterSchema,
  RotateRecoveryKeySchema,
  ResendVerificationSchema,
  VerifyEmailSchema,
  type DeviceSummary,
  type LoginResponse,
  type PreloginResponse,
  type RecoverStartResponse,
  type SessionTokens
} from '../../../src/shared/account'
import { ACCESS_TTL_S, HttpError, REFRESH_TTL_MS, parse, requireAuth, type Ctx } from '../app'
import {
  DEFAULT_KDF,
  dummyVerify,
  fakeSalt,
  hashSecret,
  newToken,
  tokenHash,
  verifySecret
} from '../crypto'
import type { Db } from '../db/client'
import { auditLog, devices, emailTokens, sessions, users } from '../db/schema'
import { getEntitlements } from '../plans'

const VERIFY_TTL_MS = 24 * 60 * 60 * 1000
const INVALID = (): HttpError =>
  new HttpError(401, 'invalid_credentials', 'Email atau password salah.')

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

export async function createSession(
  db: Db | Tx,
  deviceId: string,
  now: Date
): Promise<SessionTokens> {
  const accessToken = newToken()
  const refreshToken = newToken()
  await db.insert(sessions).values({
    deviceId,
    accessHash: tokenHash(accessToken),
    accessExpiresAt: new Date(now.getTime() + ACCESS_TTL_S * 1000),
    refreshHash: tokenHash(refreshToken),
    refreshExpiresAt: new Date(now.getTime() + REFRESH_TTL_MS)
  })
  return { accessToken, refreshToken, expiresIn: ACCESS_TTL_S }
}

/**
 * Cabut perangkat. Sesinya sengaja tidak dihapus: request berikutnya mendapat `device_revoked`
 * (bukan sekadar `unauthorized`) sehingga app tahu harus menghapus data akun dari perangkat itu.
 */
export async function revokeDevice(db: Db | Tx, deviceId: string, now: Date): Promise<void> {
  await db.update(devices).set({ revokedAt: now }).where(eq(devices.id, deviceId))
}

export async function listDevices(
  db: Db,
  userId: string,
  currentId?: string
): Promise<DeviceSummary[]> {
  const rows = await db
    .select()
    .from(devices)
    .where(and(eq(devices.userId, userId), isNull(devices.revokedAt)))
    .orderBy(devices.createdAt)
  return rows.map((d) => ({
    id: d.id,
    name: d.name,
    platform: d.platform,
    createdAt: d.createdAt.getTime(),
    lastSeenAt: d.lastSeenAt?.getTime() ?? null,
    current: d.id === currentId
  }))
}

async function audit(
  db: Db | Tx,
  userId: string | null,
  event: string,
  detail: Record<string, unknown> = {}
): Promise<void> {
  await db.insert(auditLog).values({ userId, event, detail })
}

export function registerAuthRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx
  const limited = { config: ctx.authRateLimit }

  async function sendVerification(userId: string, email: string): Promise<void> {
    const token = newToken()
    await db.insert(emailTokens).values({
      tokenHash: tokenHash(token),
      userId,
      purpose: 'verify',
      expiresAt: new Date(ctx.now().getTime() + VERIFY_TTL_MS)
    })
    const link = `${ctx.config.PUBLIC_URL.replace(/\/$/, '')}/verify-email?token=${token}`
    await ctx.mailer.send({
      to: email,
      subject: 'Verifikasi email akun Shellport',
      text: `Klik link berikut untuk memverifikasi email akun Shellport kamu (berlaku 24 jam):\n\n${link}\n\nAbaikan email ini jika kamu tidak mendaftar.`
    })
  }

  async function verifyToken(token: string): Promise<boolean> {
    const row = (
      await db
        .select()
        .from(emailTokens)
        .where(and(eq(emailTokens.tokenHash, tokenHash(token)), eq(emailTokens.purpose, 'verify')))
    )[0]
    if (!row || row.expiresAt <= ctx.now()) return false
    await db.update(users).set({ emailVerifiedAt: ctx.now() }).where(eq(users.id, row.userId))
    await db.delete(emailTokens).where(eq(emailTokens.userId, row.userId))
    await audit(db, row.userId, 'email_verified')
    return true
  }

  app.post('/auth/prelogin', limited, async (req): Promise<PreloginResponse> => {
    const { email } = parse(PreloginSchema, req.body)
    const u = (
      await db
        .select({ salt: users.salt, kdf: users.kdf })
        .from(users)
        .where(eq(users.email, email))
    )[0]
    return u ?? { salt: fakeSalt(ctx.config.SERVER_SECRET, email), kdf: DEFAULT_KDF }
  })

  app.post('/auth/register', limited, async (req, reply) => {
    const input = parse(RegisterSchema, req.body)
    const existing = (
      await db.select({ id: users.id }).from(users).where(eq(users.email, input.email))
    )[0]
    if (existing) {
      // Respons sama seperti pendaftaran baru (tidak membocorkan email terdaftar).
      await ctx.mailer.send({
        to: input.email,
        subject: 'Percobaan pendaftaran akun Shellport',
        text: 'Seseorang mencoba mendaftar dengan email ini, padahal akunnya sudah ada. Jika itu kamu, masuk saja atau gunakan recovery key. Jika bukan, abaikan email ini.'
      })
      return reply.status(202).send({ ok: true })
    }
    const [user] = await db
      .insert(users)
      .values({
        email: input.email,
        salt: input.salt,
        kdf: input.kdf,
        authHash: await hashSecret(input.authKey),
        wrappedAk: input.wrappedAk,
        wrappedAkRecovery: input.wrappedAkRecovery,
        recoveryAuthHash: await hashSecret(input.recoveryAuth)
      })
      .returning({ id: users.id })
    await audit(db, user!.id, 'register')
    await sendVerification(user!.id, input.email)
    return reply.status(202).send({ ok: true })
  })

  app.post('/auth/verify-email', limited, async (req) => {
    const { token } = parse(VerifyEmailSchema, req.body)
    if (!(await verifyToken(token))) {
      throw new HttpError(400, 'invalid_request', 'Link verifikasi tidak valid atau kedaluwarsa.')
    }
    return { ok: true }
  })

  /** Link dari email (dibuka di browser). */
  app.get('/verify-email', limited, async (req, reply) => {
    const token = (req.query as { token?: unknown }).token
    const ok = typeof token === 'string' && token.length <= 128 && (await verifyToken(token))
    reply.type('text/html; charset=utf-8')
    return reply
      .status(ok ? 200 : 400)
      .send(
        `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Shellport</title>` +
          `<body style="font-family:system-ui;max-width:28rem;margin:4rem auto;padding:0 1rem">` +
          (ok
            ? '<h1>Email terverifikasi</h1><p>Kembali ke aplikasi Shellport untuk masuk.</p>'
            : '<h1>Link tidak valid</h1><p>Link verifikasi tidak valid atau sudah kedaluwarsa. Minta link baru dari aplikasi.</p>') +
          '</body>'
      )
  })

  app.post('/auth/resend-verification', limited, async (req, reply) => {
    const { email } = parse(ResendVerificationSchema, req.body)
    const u = (await db.select().from(users).where(eq(users.email, email)))[0]
    if (u && !u.emailVerifiedAt) await sendVerification(u.id, email)
    return reply.status(202).send({ ok: true })
  })

  app.post('/auth/login', limited, async (req): Promise<LoginResponse> => {
    const input = parse(LoginSchema, req.body)
    const u = (await db.select().from(users).where(eq(users.email, input.email)))[0]
    if (!u) {
      await dummyVerify(input.authKey)
      throw INVALID()
    }
    if (!(await verifySecret(u.authHash, input.authKey))) {
      await audit(db, u.id, 'login_failed')
      throw INVALID()
    }
    if (!u.emailVerifiedAt) {
      throw new HttpError(
        403,
        'email_unverified',
        'Verifikasi email dulu lewat link yang kami kirim.'
      )
    }
    const now = ctx.now()

    let deviceId: string | null = null
    if (input.deviceId) {
      const d = (
        await db
          .select()
          .from(devices)
          .where(
            and(eq(devices.id, input.deviceId), eq(devices.userId, u.id), isNull(devices.revokedAt))
          )
      )[0]
      if (d) {
        deviceId = d.id
        await db
          .update(devices)
          .set({ ...input.device, lastSeenAt: now })
          .where(eq(devices.id, d.id))
      }
    }
    if (!deviceId) {
      const ent = await getEntitlements(db, u.id, now)
      const max = ent.limits.maxDevices
      if (max !== null && ent.usage.devices >= max) {
        const replace = input.replaceDeviceId
          ? (
              await db
                .select()
                .from(devices)
                .where(
                  and(
                    eq(devices.id, input.replaceDeviceId),
                    eq(devices.userId, u.id),
                    isNull(devices.revokedAt)
                  )
                )
            )[0]
          : undefined
        if (!replace) {
          throw new HttpError(
            403,
            'device_limit',
            `Batas ${max} perangkat untuk paket ${ent.plan.name} sudah tercapai.`,
            {
              devices: await listDevices(db, u.id)
            }
          )
        }
        await revokeDevice(db, replace.id, now)
        await audit(db, u.id, 'device_revoked', { deviceId: replace.id, reason: 'replaced' })
      }
      const [d] = await db
        .insert(devices)
        .values({ userId: u.id, ...input.device, lastSeenAt: now })
        .returning({ id: devices.id })
      deviceId = d!.id
    }
    const tokens = await createSession(db, deviceId, now)
    await audit(db, u.id, 'login', { deviceId })
    return {
      ...tokens,
      deviceId,
      wrappedAk: u.wrappedAk,
      wrappedAkRecovery: u.wrappedAkRecovery,
      salt: u.salt,
      kdf: u.kdf
    }
  })

  app.post('/auth/refresh', limited, async (req): Promise<SessionTokens> => {
    const { refreshToken } = parse(RefreshSchema, req.body)
    const hash = tokenHash(refreshToken)
    const now = ctx.now()
    const row = (
      await db
        .select({ session: sessions, device: devices })
        .from(sessions)
        .innerJoin(devices, eq(devices.id, sessions.deviceId))
        .where(eq(sessions.refreshHash, hash))
    )[0]
    if (!row) {
      // Refresh token lama dipakai lagi setelah dirotasi → kemungkinan dicuri: cabut perangkatnya.
      const reused = (
        await db.select().from(sessions).where(eq(sessions.previousRefreshHash, hash))
      )[0]
      if (reused) {
        await revokeDevice(db, reused.deviceId, now)
        const d = (
          await db
            .select({ userId: devices.userId })
            .from(devices)
            .where(eq(devices.id, reused.deviceId))
        )[0]
        await audit(db, d?.userId ?? null, 'device_revoked', {
          deviceId: reused.deviceId,
          reason: 'refresh_reuse'
        })
        throw new HttpError(
          401,
          'device_revoked',
          'Akses perangkat ini dicabut demi keamanan. Silakan masuk lagi.'
        )
      }
      throw new HttpError(401, 'unauthorized', 'Silakan masuk lagi.')
    }
    if (row.device.revokedAt)
      throw new HttpError(401, 'device_revoked', 'Akses perangkat ini sudah dicabut.')
    if (row.session.refreshExpiresAt <= now)
      throw new HttpError(401, 'unauthorized', 'Sesi kedaluwarsa. Silakan masuk lagi.')
    const accessToken = newToken()
    const nextRefresh = newToken()
    await db
      .update(sessions)
      .set({
        accessHash: tokenHash(accessToken),
        accessExpiresAt: new Date(now.getTime() + ACCESS_TTL_S * 1000),
        refreshHash: tokenHash(nextRefresh),
        refreshExpiresAt: new Date(now.getTime() + REFRESH_TTL_MS),
        previousRefreshHash: hash
      })
      .where(eq(sessions.id, row.session.id))
    return { accessToken, refreshToken: nextRefresh, expiresIn: ACCESS_TTL_S }
  })

  app.post('/auth/logout', { preHandler: ctx.authenticate }, async (req) => {
    const auth = requireAuth(req)
    await revokeDevice(db, auth.deviceId, ctx.now())
    await audit(db, auth.userId, 'logout', { deviceId: auth.deviceId })
    return { ok: true }
  })

  app.post('/auth/recover/start', limited, async (req): Promise<RecoverStartResponse> => {
    const { email, recoveryAuth } = parse(RecoverStartSchema, req.body)
    const u = (await db.select().from(users).where(eq(users.email, email)))[0]
    if (!u) {
      await dummyVerify(recoveryAuth)
      throw new HttpError(401, 'invalid_credentials', 'Email atau recovery key salah.')
    }
    if (!(await verifySecret(u.recoveryAuthHash, recoveryAuth))) {
      await audit(db, u.id, 'recover_failed')
      throw new HttpError(401, 'invalid_credentials', 'Email atau recovery key salah.')
    }
    return { wrappedAkRecovery: u.wrappedAkRecovery }
  })

  app.post('/auth/recover/finish', limited, async (req) => {
    const input = parse(RecoverFinishSchema, req.body)
    const u = (await db.select().from(users).where(eq(users.email, input.email)))[0]
    if (!u || !(await verifySecret(u.recoveryAuthHash, input.recoveryAuth))) {
      if (!u) await dummyVerify(input.recoveryAuth)
      throw new HttpError(401, 'invalid_credentials', 'Email atau recovery key salah.')
    }
    const now = ctx.now()
    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          salt: input.salt,
          kdf: input.kdf,
          authHash: await hashSecret(input.authKey),
          wrappedAk: input.wrappedAk,
          // Recovery dengan email = bukti kepemilikan email juga.
          emailVerifiedAt: u.emailVerifiedAt ?? now
        })
        .where(eq(users.id, u.id))
      // Password lama dianggap bocor/terlupa: semua perangkat harus masuk lagi.
      for (const d of await tx
        .select({ id: devices.id })
        .from(devices)
        .where(eq(devices.userId, u.id))) {
        await tx.delete(sessions).where(eq(sessions.deviceId, d.id))
      }
      await audit(tx, u.id, 'recovered')
    })
    return { ok: true }
  })

  app.post('/auth/recovery-key', { preHandler: ctx.authenticate, ...limited }, async (req) => {
    const auth = requireAuth(req)
    const input = parse(RotateRecoveryKeySchema, req.body)
    const u = (await db.select().from(users).where(eq(users.id, auth.userId)))[0]
    if (!u || !(await verifySecret(u.authHash, input.currentAuthKey))) {
      throw new HttpError(401, 'invalid_credentials', 'Password saat ini salah.')
    }
    await db
      .update(users)
      .set({
        wrappedAkRecovery: input.wrappedAkRecovery,
        recoveryAuthHash: await hashSecret(input.recoveryAuth)
      })
      .where(eq(users.id, u.id))
    await audit(db, u.id, 'recovery_key_rotated')
    return { ok: true }
  })

  app.post('/auth/change-password', { preHandler: ctx.authenticate, ...limited }, async (req) => {
    const auth = requireAuth(req)
    const input = parse(ChangePasswordSchema, req.body)
    const u = (await db.select().from(users).where(eq(users.id, auth.userId)))[0]
    if (!u || !(await verifySecret(u.authHash, input.currentAuthKey))) {
      throw new HttpError(401, 'invalid_credentials', 'Password saat ini salah.')
    }
    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          salt: input.salt,
          kdf: input.kdf,
          authHash: await hashSecret(input.authKey),
          wrappedAk: input.wrappedAk
        })
        .where(eq(users.id, u.id))
      // Perangkat lain harus masuk lagi dengan password baru; perangkat ini tetap.
      const others = await tx
        .select({ id: devices.id })
        .from(devices)
        .where(and(eq(devices.userId, u.id), ne(devices.id, auth.deviceId)))
      for (const d of others) await tx.delete(sessions).where(eq(sessions.deviceId, d.id))
      await audit(tx, u.id, 'password_changed')
    })
    return { ok: true }
  })
}
