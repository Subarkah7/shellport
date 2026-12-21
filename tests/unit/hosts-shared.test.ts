import { describe, expect, it } from 'vitest'
import { HostInputSchema, parseTags, searchHosts, type HostSummary } from '../../src/shared/hosts'

function host(i: number, extra: Partial<HostSummary> = {}): HostSummary {
  return {
    id: `id-${i}`,
    groupId: null,
    label: `server-${i}`,
    hostname: `10.0.${Math.floor(i / 256)}.${i % 256}`,
    port: 22,
    username: i % 2 ? 'ubuntu' : 'root',
    authType: 'password',
    hasPassword: false,
    keyId: null,
    jumpHostId: null,
    tags: i % 3 === 0 ? ['prod', 'web'] : ['staging'],
    color: null,
    lastConnectedAt: null,
    createdAt: 0,
    updatedAt: 0,
    ...extra
  }
}

describe('searchHosts', () => {
  const hosts = Array.from({ length: 500 }, (_, i) => host(i))

  it('matches label, hostname, and tags case-insensitively', () => {
    expect(searchHosts(hosts, 'SERVER-42').map((h) => h.label)).toContain('server-42')
    // substring: 10.0.1.5 juga cocok dengan 10.0.1.50–59
    expect(searchHosts(hosts, '10.0.1.5').map((h) => h.label)).toContain('server-261')
    expect(searchHosts(hosts, '10.0.1.5')).toHaveLength(11)
    expect(searchHosts(hosts, 'prod')).toHaveLength(167)
  })

  it('requires every term to match', () => {
    expect(
      searchHosts(hosts, 'prod ubuntu').every(
        (h) => h.tags.includes('prod') && h.username === 'ubuntu'
      )
    ).toBe(true)
  })

  it('returns everything for an empty query', () => {
    expect(searchHosts(hosts, '   ')).toHaveLength(500)
  })

  it('searches 500 hosts in well under 100 ms', () => {
    const start = performance.now()
    for (const q of ['srv', 'prod', '10.0.1', 'server-49', 'staging root', 'nope'])
      searchHosts(hosts, q)
    const perQuery = (performance.now() - start) / 6
    expect(perQuery).toBeLessThan(100)
  })
})

describe('host input schema', () => {
  const base = { label: 'x', hostname: 'example.com', username: 'root', authType: 'agent' as const }

  it('defaults port to 22 and nullables to null', () => {
    expect(HostInputSchema.parse(base)).toMatchObject({
      port: 22,
      groupId: null,
      jumpHostId: null,
      tags: []
    })
  })

  it('accepts IPv4 and IPv6, rejects URLs and spaces', () => {
    for (const hostname of ['192.168.1.1', '::1', '[fe80::1%en0]', 'my-host.local']) {
      expect(HostInputSchema.safeParse({ ...base, hostname }).success).toBe(true)
    }
    for (const hostname of ['ssh://x', 'a b', '', 'x/y']) {
      expect(HostInputSchema.safeParse({ ...base, hostname }).success).toBe(false)
    }
  })

  it('rejects invalid ports and colors', () => {
    expect(HostInputSchema.safeParse({ ...base, port: 0 }).success).toBe(false)
    expect(HostInputSchema.safeParse({ ...base, port: 70000 }).success).toBe(false)
    expect(HostInputSchema.safeParse({ ...base, color: 'red' }).success).toBe(false)
  })
})

describe('parseTags', () => {
  it('splits on commas/whitespace, lowercases, dedupes', () => {
    expect(parseTags(' Prod, web  prod,,DB ')).toEqual(['prod', 'web', 'db'])
  })
})
