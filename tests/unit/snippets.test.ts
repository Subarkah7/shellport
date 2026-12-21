import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DbHandle } from '../../src/main/db/client'
import { SnippetsRepo } from '../../src/main/db/snippets-repo'
import {
  SnippetInputSchema,
  extractVariables,
  fillVariables,
  searchSnippets
} from '../../src/shared/snippets'
import { memoryDb } from '../helpers/db'

describe('snippet variables', () => {
  it('extracts unique names in order, tolerating spaces', () => {
    expect(
      extractVariables('docker logs -f {{container}} --tail {{ lines }} | grep {{container}}')
    ).toEqual(['container', 'lines'])
    expect(extractVariables('echo {{a-b}} {{_x1}} {{1bad}} {{}} {{ spaced name }}')).toEqual([
      'a-b',
      '_x1'
    ])
    expect(extractVariables('no vars here')).toEqual([])
  })

  it('fills every occurrence and leaves other braces alone', () => {
    const cmd = 'kubectl -n {{ns}} logs {{pod}} && echo {{ns}} ${HOME} {{1bad}}'
    expect(fillVariables(cmd, { ns: 'prod', pod: 'api-1' })).toBe(
      'kubectl -n prod logs api-1 && echo prod ${HOME} {{1bad}}'
    )
    expect(fillVariables('ssh {{user}}@h', {})).toBe('ssh @h')
  })

  it('searches label, command, and tags', () => {
    const list = [
      { label: 'Disk usage', command: 'df -h', tags: ['ops'] },
      { label: 'Tail logs', command: 'tail -f {{file}}', tags: ['logs'] }
    ]
    expect(searchSnippets(list, 'tail').map((s) => s.label)).toEqual(['Tail logs'])
    expect(searchSnippets(list, 'ops df').map((s) => s.label)).toEqual(['Disk usage'])
  })

  it('validates input', () => {
    expect(SnippetInputSchema.safeParse({ label: 'x', command: '   ' }).success).toBe(false)
    expect(SnippetInputSchema.safeParse({ label: '', command: 'ls' }).success).toBe(false)
    expect(
      SnippetInputSchema.parse({ label: ' Disk ', command: 'df -h', tags: ['Ops'] })
    ).toMatchObject({
      label: 'Disk',
      tags: ['ops']
    })
  })
})

describe('SnippetsRepo', () => {
  let h: DbHandle
  beforeEach(() => (h = memoryDb()))
  afterEach(() => h.close())

  it('creates, updates, sorts, and deletes snippets', () => {
    const repo = new SnippetsRepo(h.db)
    const b = repo.upsert(SnippetInputSchema.parse({ label: 'b-snippet', command: 'uptime' }))
    repo.upsert(SnippetInputSchema.parse({ label: 'A snippet', command: 'whoami', tags: ['x'] }))
    repo.upsert(SnippetInputSchema.parse({ id: b.id, label: 'b-snippet', command: 'uptime -p' }))
    expect(repo.list().map((s) => [s.label, s.command])).toEqual([
      ['A snippet', 'whoami'],
      ['b-snippet', 'uptime -p']
    ])
    repo.delete(b.id)
    expect(repo.list()).toHaveLength(1)
  })
})
