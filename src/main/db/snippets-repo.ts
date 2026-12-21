import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import type { z } from 'zod'
import type { SnippetInputSchema, SnippetSummary } from '../../shared/snippets'
import type { Db } from './client'
import { snippets } from './schema'

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export class SnippetsRepo {
  constructor(private readonly db: Db) {}

  list(): SnippetSummary[] {
    return this.db
      .select()
      .from(snippets)
      .all()
      .sort((a, b) => collator.compare(a.label, b.label))
  }

  upsert(input: z.output<typeof SnippetInputSchema>): SnippetSummary {
    const values = { label: input.label, command: input.command, tags: input.tags }
    let id = input.id
    if (id) {
      this.db.update(snippets).set(values).where(eq(snippets.id, id)).run()
    } else {
      id = randomUUID()
      this.db
        .insert(snippets)
        .values({ id, ...values, createdAt: Date.now() })
        .run()
    }
    return this.db.select().from(snippets).where(eq(snippets.id, id)).get() as SnippetSummary
  }

  delete(id: string): void {
    this.db.delete(snippets).where(eq(snippets.id, id)).run()
  }
}
