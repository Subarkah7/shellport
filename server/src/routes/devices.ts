import { and, eq, isNull } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { RenameDeviceSchema, type DeviceSummary } from '../../../src/shared/account'
import { HttpError, parse, requireAuth, type Ctx } from '../app'
import { auditLog, devices } from '../db/schema'
import { listDevices, revokeDevice } from './auth'

const Params = z.object({ id: z.string().uuid() })

export function registerDeviceRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx
  const auth = { preHandler: ctx.authenticate }

  async function owned(userId: string, id: string): Promise<void> {
    const d = (
      await db
        .select({ id: devices.id })
        .from(devices)
        .where(and(eq(devices.id, id), eq(devices.userId, userId), isNull(devices.revokedAt)))
    )[0]
    if (!d) throw new HttpError(404, 'not_found', 'Perangkat tidak ditemukan.')
  }

  app.get('/devices', auth, async (req): Promise<DeviceSummary[]> => {
    const a = requireAuth(req)
    return listDevices(db, a.userId, a.deviceId)
  })

  app.patch('/devices/:id', auth, async (req) => {
    const a = requireAuth(req)
    const { id } = parse(Params, req.params)
    const { name } = parse(RenameDeviceSchema, req.body)
    await owned(a.userId, id)
    await db.update(devices).set({ name }).where(eq(devices.id, id))
    return { ok: true }
  })

  /** Cabut akses perangkat (termasuk perangkat ini sendiri). */
  app.delete('/devices/:id', auth, async (req) => {
    const a = requireAuth(req)
    const { id } = parse(Params, req.params)
    await owned(a.userId, id)
    await revokeDevice(db, id, ctx.now())
    await db.insert(auditLog).values({
      userId: a.userId,
      event: 'device_revoked',
      detail: { deviceId: id, by: a.deviceId }
    })
    return { ok: true }
  })
}
