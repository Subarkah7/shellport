import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import type { z } from 'zod'
import type { ForwardInputSchema, ForwardSummary } from '../../shared/forwards'
import type { Db } from './client'
import { hosts, portForwards } from './schema'
import type { ForwardSpec } from '../forward/forward-manager'

type ParsedInput = z.output<typeof ForwardInputSchema>
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export class ForwardValidationError extends Error {}

export class ForwardsRepo {
  constructor(private readonly db: Db) {}

  list(): Omit<ForwardSummary, 'status'>[] {
    return this.db
      .select({
        id: portForwards.id,
        hostId: portForwards.hostId,
        hostLabel: hosts.label,
        label: portForwards.label,
        type: portForwards.type,
        bindAddress: portForwards.bindAddress,
        bindPort: portForwards.bindPort,
        destHost: portForwards.destHost,
        destPort: portForwards.destPort
      })
      .from(portForwards)
      .innerJoin(hosts, eq(hosts.id, portForwards.hostId))
      .all()
      .sort((a, b) => collator.compare(a.label, b.label))
  }

  get(id: string): ForwardSpec | undefined {
    return this.db.select().from(portForwards).where(eq(portForwards.id, id)).get()
  }

  upsert(input: ParsedInput): string {
    const host = this.db
      .select({ id: hosts.id })
      .from(hosts)
      .where(eq(hosts.id, input.hostId))
      .get()
    if (!host) throw new ForwardValidationError('Host tidak ditemukan')
    const values = {
      hostId: input.hostId,
      label: input.label,
      type: input.type,
      bindAddress: input.bindAddress,
      bindPort: input.bindPort,
      destHost: input.type === 'dynamic' ? null : input.destHost,
      destPort: input.type === 'dynamic' ? null : input.destPort
    }
    if (input.id) {
      if (!this.get(input.id)) throw new ForwardValidationError('Preset tidak ditemukan')
      this.db.update(portForwards).set(values).where(eq(portForwards.id, input.id)).run()
      return input.id
    }
    const id = randomUUID()
    this.db
      .insert(portForwards)
      .values({ id, ...values })
      .run()
    return id
  }

  delete(id: string): void {
    this.db.delete(portForwards).where(eq(portForwards.id, id)).run()
  }
}
