import { and, eq, gt, inArray, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import type { PlanLimits } from '../../../src/shared/account'
import {
  PullQuerySchema,
  PushBodySchema,
  type PullResponse,
  type PushResponse,
  type SyncType
} from '../../../src/shared/sync'
import { HttpError, parse, requireAuth, type Ctx } from '../app'
import { records, users } from '../db/schema'
import { LIMITED_TYPES, getEntitlements, lockUserRev, startTrialIfEligible } from '../plans'

export function registerSyncRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx
  const auth = { preHandler: ctx.authenticate }

  /** Sync hanya untuk paket yang mengizinkan; trial dimulai otomatis saat pertama kali dipakai. */
  async function requireSync(userId: string): Promise<PlanLimits> {
    const now = ctx.now()
    await startTrialIfEligible(db, userId, ctx.config.TRIAL_PLAN, now)
    const ent = await getEntitlements(db, userId, now)
    if (!ent.syncEnabled) {
      throw new HttpError(402, 'sync_not_enabled', 'Sync antar perangkat butuh paket berbayar.', {
        plan: ent.plan,
        status: ent.status
      })
    }
    return ent.limits
  }

  app.get('/sync/records', auth, async (req): Promise<PullResponse> => {
    const a = requireAuth(req)
    const q = parse(PullQuerySchema, req.query)
    await requireSync(a.userId)
    const rows = await db
      .select({
        type: records.type,
        id: records.id,
        rev: records.rev,
        deleted: records.deleted,
        updatedAt: records.updatedAt,
        blob: records.blob
      })
      .from(records)
      .where(and(eq(records.userId, a.userId), gt(records.rev, q.since)))
      .orderBy(records.rev)
      .limit(q.limit + 1)
    const page = rows.slice(0, q.limit)
    return {
      records: page,
      cursor: page.length ? page[page.length - 1]!.rev : q.since,
      hasMore: rows.length > q.limit
    }
  })

  app.post('/sync/records', auth, async (req, reply) => {
    const a = requireAuth(req)
    const body = parse(PushBodySchema, req.body)
    const limits = await requireSync(a.userId)
    const now = ctx.now()

    const res = await db.transaction(async (tx): Promise<PushResponse> => {
      let rev = await lockUserRev(tx, a.userId)
      const out: Required<PushResponse> = { accepted: [], conflicts: [], rejected: [] }
      const ids = [...new Set(body.records.map((r) => r.id))]
      const current = new Map<string, { rev: number; deleted: boolean }>()
      if (ids.length) {
        const rows = await tx
          .select({
            type: records.type,
            id: records.id,
            rev: records.rev,
            deleted: records.deleted
          })
          .from(records)
          .where(and(eq(records.userId, a.userId), inArray(records.id, ids)))
        for (const r of rows) current.set(`${r.type}\n${r.id}`, r)
      }
      const aliveRows = await tx
        .select({ type: records.type, n: sql<string>`count(*)` })
        .from(records)
        .where(and(eq(records.userId, a.userId), eq(records.deleted, false)))
        .groupBy(records.type)
      const alive = new Map<SyncType, number>(aliveRows.map((r) => [r.type, Number(r.n)]))

      for (const r of body.records) {
        const k = `${r.type}\n${r.id}`
        const cur = current.get(k)
        if ((cur?.rev ?? 0) !== r.baseRev) {
          out.conflicts.push({ type: r.type, id: r.id })
          continue
        }
        const wasAlive = !!cur && !cur.deleted
        const becomesAlive = !r.deleted && !wasAlive
        const limitKey = LIMITED_TYPES[r.type]
        const limit = limitKey ? limits[limitKey] : null
        if (becomesAlive && limit !== null && (alive.get(r.type) ?? 0) >= limit) {
          out.rejected.push({ type: r.type, id: r.id, reason: 'limit_exceeded' })
          continue
        }
        rev += 1
        const values = {
          rev,
          deleted: r.deleted,
          updatedAt: r.updatedAt,
          blob: r.blob,
          serverUpdatedAt: now
        }
        await tx
          .insert(records)
          .values({ userId: a.userId, type: r.type, id: r.id, ...values })
          .onConflictDoUpdate({ target: [records.userId, records.type, records.id], set: values })
        current.set(k, { rev, deleted: r.deleted })
        if (becomesAlive) alive.set(r.type, (alive.get(r.type) ?? 0) + 1)
        if (wasAlive && r.deleted) alive.set(r.type, (alive.get(r.type) ?? 0) - 1)
        out.accepted.push({ type: r.type, id: r.id, rev })
      }
      await tx.update(users).set({ rev }).where(eq(users.id, a.userId))
      return out
    })
    // 409 bila ada konflik baseRev; record lain dalam batch tetap diterima (lihat body).
    return reply.status(res.conflicts.length ? 409 : 200).send(res)
  })
}
