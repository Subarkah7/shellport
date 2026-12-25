import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import {
  DeleteAccountSchema,
  type Entitlements,
  type MeResponse
} from '../../../src/shared/account'
import { HttpError, parse, requireAuth, type Ctx } from '../app'
import { verifySecret } from '../crypto'
import { auditLog, users } from '../db/schema'
import { getEntitlements } from '../plans'

export function registerMeRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx
  const auth = { preHandler: ctx.authenticate }

  app.get('/me', auth, async (req): Promise<MeResponse> => {
    const a = requireAuth(req)
    const u = (await db.select().from(users).where(eq(users.id, a.userId)))[0]
    if (!u) throw new HttpError(401, 'unauthorized', 'Silakan masuk lagi.')
    return {
      email: u.email,
      emailVerified: !!u.emailVerifiedAt,
      entitlements: await getEntitlements(db, a.userId, ctx.now())
    }
  })

  app.get('/me/entitlements', auth, async (req): Promise<Entitlements> => {
    const a = requireAuth(req)
    return getEntitlements(db, a.userId, ctx.now())
  })

  /** Hapus akun beserta semua data di server (butuh password). */
  app.delete('/me', { preHandler: ctx.authenticate, config: ctx.authRateLimit }, async (req) => {
    const a = requireAuth(req)
    const { authKey } = parse(DeleteAccountSchema, req.body)
    const u = (await db.select().from(users).where(eq(users.id, a.userId)))[0]
    if (!u || !(await verifySecret(u.authHash, authKey))) {
      throw new HttpError(401, 'invalid_credentials', 'Password salah.')
    }
    await db.delete(users).where(eq(users.id, a.userId))
    await db.insert(auditLog).values({ userId: null, event: 'account_deleted' })
    return { ok: true }
  })
}
