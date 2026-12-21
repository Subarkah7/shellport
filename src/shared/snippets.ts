import { z } from 'zod'
import { TagsSchema } from './hosts'

export interface SnippetSummary {
  id: string
  label: string
  command: string
  tags: string[]
  createdAt: number
}

export const SnippetInputSchema = z.object({
  id: z.string().uuid().optional(),
  label: z.string().trim().min(1, 'Label wajib diisi').max(100),
  command: z
    .string()
    .min(1, 'Perintah wajib diisi')
    .max(10_000)
    .refine((c) => c.trim().length > 0, 'Perintah wajib diisi'),
  tags: TagsSchema.default([])
})
export type SnippetInput = z.input<typeof SnippetInputSchema>

/** `{{nama}}` — huruf/angka/_/-, diawali huruf atau _. Spasi di dalam kurung diizinkan. */
const VARIABLE_RE = /\{\{\s*([A-Za-z_][\w-]*)\s*\}\}/g

/** Nama variabel unik sesuai urutan kemunculan. */
export function extractVariables(command: string): string[] {
  const seen = new Set<string>()
  for (const m of command.matchAll(VARIABLE_RE)) seen.add(m[1]!)
  return [...seen]
}

/** Ganti semua `{{nama}}` dengan nilainya (apa adanya, tanpa escaping shell). */
export function fillVariables(command: string, values: Record<string, string>): string {
  return command.replace(VARIABLE_RE, (_m, name: string) => values[name] ?? '')
}

export function searchSnippets<T extends Pick<SnippetSummary, 'label' | 'command' | 'tags'>>(
  snippets: readonly T[],
  query: string
): T[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!terms.length) return [...snippets]
  return snippets.filter((s) => {
    const hay = `${s.label}\n${s.command}\n${s.tags.join('\n')}`.toLowerCase()
    return terms.every((t) => hay.includes(t))
  })
}
