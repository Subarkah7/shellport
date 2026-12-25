import { and, count, desc, eq, isNull, sql } from 'drizzle-orm'
import type { Entitlements, PlanLimits } from '../../src/shared/account'
import type { SyncType } from '../../src/shared/sync'
import type { Db } from './db/client'
import { devices, plans, records, subscriptions, users } from './db/schema'

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
type Conn = Db | Tx

const FREE_FALLBACK = {
  code: 'free',
  name: 'Gratis',
  syncEnabled: false,
  maxDevices: null,
  maxHosts: null,
  maxKeys: null,
  maxSnippets: null,
  maxForwards: null
}

/** Tipe record yang dibatasi paket → kolom batasnya. Grup & known host tidak dibatasi. */
export const LIMITED_TYPES: Partial<Record<SyncType, keyof PlanLimits>> = {
  host: 'maxHosts',
  key: 'maxKeys',
  snippet: 'maxSnippets',
  forward: 'maxForwards'
}

const DAY = 24 * 60 * 60 * 1000

/**
 * Trial otomatis saat akun pertama kali memakai sync: sekali per akun, tanpa pembayaran.
 * @returns true bila trial baru dibuat.
 */
export async function startTrialIfEligible(
  db: Conn,
  userId: string,
  planCode: string,
  now: Date
): Promise<boolean> {
  const user = await db
    .select({ trialUsed: users.trialUsed })
    .from(users)
    .where(eq(users.id, userId))
  if (!user[0] || user[0].trialUsed) return false
  const existing = await db
    .select({ id: subscriptions.id })
    .from(subscriptions)
    .where(eq(subscriptions.userId, userId))
    .limit(1)
  if (existing.length) return false
  const plan = (await db.select().from(plans).where(eq(plans.code, planCode)))[0]
  if (!plan || !plan.syncEnabled || !plan.trialDays) return false
  await db.insert(subscriptions).values({
    userId,
    planCode,
    status: 'trialing',
    trialEndsAt: new Date(now.getTime() + plan.trialDays * DAY)
  })
  await db.update(users).set({ trialUsed: true }).where(eq(users.id, userId))
  return true
}

export async function usageOf(db: Conn, userId: string): Promise<Entitlements['usage']> {
  const rows = await db
    .select({ type: records.type, n: count() })
    .from(records)
    .where(and(eq(records.userId, userId), eq(records.deleted, false)))
    .groupBy(records.type)
  const by = Object.fromEntries(rows.map((r) => [r.type, Number(r.n)])) as Record<string, number>
  const dev = await db
    .select({ n: count() })
    .from(devices)
    .where(and(eq(devices.userId, userId), isNull(devices.revokedAt)))
  return {
    devices: Number(dev[0]?.n ?? 0),
    hosts: by['host'] ?? 0,
    keys: by['key'] ?? 0,
    snippets: by['snippet'] ?? 0,
    forwards: by['forward'] ?? 0
  }
}

/** Entitlement dihitung dari langganan terbaru; trial yang lewat waktu ditandai expired. */
export async function getEntitlements(db: Conn, userId: string, now: Date): Promise<Entitlements> {
  const sub = (
    await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.userId, userId))
      .orderBy(desc(subscriptions.createdAt))
      .limit(1)
  )[0]

  let valid = false
  if (sub) {
    if (sub.status === 'trialing') {
      valid = !!sub.trialEndsAt && sub.trialEndsAt > now
      if (!valid) {
        await db
          .update(subscriptions)
          .set({ status: 'expired', updatedAt: now })
          .where(eq(subscriptions.id, sub.id))
        sub.status = 'expired'
      }
    } else if (sub.status === 'active' || sub.status === 'past_due') {
      valid = true
    } else if (sub.status === 'canceled') {
      valid = !!sub.currentPeriodEnd && sub.currentPeriodEnd > now
    }
  }

  const planCode = valid && sub ? sub.planCode : 'free'
  const plan = (await db.select().from(plans).where(eq(plans.code, planCode)))[0] ?? FREE_FALLBACK
  return {
    plan: { code: plan.code, name: plan.name },
    status: sub ? sub.status : 'none',
    syncEnabled: plan.syncEnabled,
    trialEndsAt: sub?.trialEndsAt?.getTime() ?? null,
    periodEndsAt: sub?.currentPeriodEnd?.getTime() ?? null,
    limits: {
      maxDevices: plan.maxDevices,
      maxHosts: plan.maxHosts,
      maxKeys: plan.maxKeys,
      maxSnippets: plan.maxSnippets,
      maxForwards: plan.maxForwards
    },
    usage: await usageOf(db, userId)
  }
}

/** Kunci baris user (serialisasi push per akun). */
export async function lockUserRev(tx: Tx, userId: string): Promise<number> {
  const r = await tx.execute<{ rev: string }>(
    sql`SELECT rev FROM users WHERE id = ${userId} FOR UPDATE`
  )
  return Number(r.rows[0]?.rev ?? 0)
}
