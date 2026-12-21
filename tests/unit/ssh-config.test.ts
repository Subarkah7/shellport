import { describe, expect, it } from 'vitest'
import {
  matchPattern,
  parseJump,
  parseSshConfig,
  splitArgs
} from '../../src/main/import/ssh-config'

const opts = { home: '/home/me', localUser: 'me' }

describe('ssh_config parser', () => {
  it('reads concrete hosts and applies Host * defaults (first value wins)', () => {
    const { hosts } = parseSshConfig(
      `
# komentar
Host web
  HostName 10.0.0.5
  User deploy
  Port 2200

Host db
  HostName=db.internal   # komentar di akhir baris
  IdentityFile ~/.ssh/id_db

Host *
  User fallback
  Port 22
  IdentityFile ~/.ssh/id_ed25519
`,
      opts
    )
    expect(hosts.map((h) => [h.alias, h.hostname, h.user, h.port])).toEqual([
      ['web', '10.0.0.5', 'deploy', 2200],
      ['db', 'db.internal', 'fallback', 22]
    ])
    // IdentityFile kumulatif, urut sesuai kemunculan
    expect(hosts[1]!.identityFiles).toEqual(['/home/me/.ssh/id_db', '/home/me/.ssh/id_ed25519'])
    expect(hosts[0]!.identityFiles).toEqual(['/home/me/.ssh/id_ed25519'])
  })

  it('defaults hostname to alias, user to local user, port to 22', () => {
    const { hosts } = parseSshConfig('Host plain.example.com\n', opts)
    expect(hosts[0]).toMatchObject({ hostname: 'plain.example.com', user: 'me', port: 22 })
  })

  it('supports multiple aliases, wildcards, and negated patterns', () => {
    const { hosts } = parseSshConfig(
      `
Host app1 app2 *.prod !app2
  User produser
Host app?
  Port 2022
`,
      opts
    )
    expect(hosts.map((h) => [h.alias, h.user, h.port])).toEqual([
      ['app1', 'produser', 2022],
      ['app2', 'me', 2022]
    ])
  })

  it('expands %h in HostName and tokens in IdentityFile', () => {
    const { hosts } = parseSshConfig(
      `Host build\n  HostName %h.ci.example.com\n  User ci\n  IdentityFile "~/keys/%r@%h key"\n`,
      opts
    )
    expect(hosts[0]!.hostname).toBe('build.ci.example.com')
    expect(hosts[0]!.identityFiles).toEqual(['/home/me/keys/ci@build.ci.example.com key'])
  })

  it('inlines Include files (relative to ~/.ssh, with globs) in place', () => {
    const files: Record<string, string> = {
      '/home/me/.ssh/conf.d/a.conf': 'Host inc-a\n  HostName 1.1.1.1\n',
      '/home/me/.ssh/conf.d/b.conf': 'Host inc-b\n  User bee\n'
    }
    const { hosts, warnings } = parseSshConfig('Include conf.d/*.conf missing.conf\nHost top\n', {
      ...opts,
      readInclude: (pattern) =>
        Object.entries(files)
          .filter(([p]) => matchPattern(pattern, p))
          .map(([path, text]) => ({ path, text }))
    })
    expect(hosts.map((h) => h.alias)).toEqual(['inc-a', 'inc-b', 'top'])
    expect(hosts[1]!.user).toBe('bee')
    expect(warnings).toEqual(['config:1: Include missing.conf tidak ditemukan'])
  })

  it('parses ProxyJump and warns on multi-hop / ProxyCommand', () => {
    const { hosts } = parseSshConfig(
      `
Host internal
  ProxyJump bastion
Host ext
  ProxyJump ops@jump.example.com:2222
Host multi
  ProxyJump a,b
Host legacy
  ProxyCommand ssh -W %h:%p gw
Host direct
  ProxyJump none
`,
      opts
    )
    const byAlias = Object.fromEntries(hosts.map((h) => [h.alias, h]))
    expect(byAlias['internal']!.jump).toEqual({ host: 'bastion', user: undefined, port: undefined })
    expect(byAlias['ext']!.jump).toEqual({ host: 'jump.example.com', user: 'ops', port: 2222 })
    expect(byAlias['multi']!.jump).toBeUndefined()
    expect(byAlias['multi']!.warnings[0]).toMatch(/bertingkat/)
    expect(byAlias['legacy']!.warnings[0]).toMatch(/ProxyCommand/)
    expect(byAlias['direct']!.jump).toBeUndefined()
  })

  it('collects Local/Remote/DynamicForward', () => {
    const { hosts } = parseSshConfig(
      `
Host db
  LocalForward 5432 localhost:5432
  LocalForward 0.0.0.0:8080 [::1]:80
  RemoteForward 9000 127.0.0.1:3000
  DynamicForward 1080
  LocalForward nonsense
`,
      opts
    )
    expect(hosts[0]!.forwards).toEqual([
      {
        type: 'local',
        bindAddress: '127.0.0.1',
        bindPort: 5432,
        destHost: 'localhost',
        destPort: 5432
      },
      { type: 'local', bindAddress: '0.0.0.0', bindPort: 8080, destHost: '::1', destPort: 80 },
      {
        type: 'remote',
        bindAddress: '127.0.0.1',
        bindPort: 9000,
        destHost: '127.0.0.1',
        destPort: 3000
      },
      { type: 'dynamic', bindAddress: '127.0.0.1', bindPort: 1080, destHost: null, destPort: null }
    ])
    expect(hosts[0]!.warnings).toHaveLength(1)
  })

  it('skips Match blocks with a warning and ignores IdentityFile none', () => {
    const { hosts, warnings } = parseSshConfig(
      `
Host a
  IdentityFile none
Match host b
  User matched
Host c
  Port abc
`,
      opts
    )
    expect(hosts.map((h) => [h.alias, h.user, h.port, h.identityFiles.length])).toEqual([
      ['a', 'me', 22, 0],
      ['c', 'me', 22, 0]
    ])
    expect(warnings[0]).toMatch(/Match tidak didukung/)
    expect(hosts[1]!.warnings[0]).toMatch(/Port "abc"/)
  })
})

describe('helpers', () => {
  it('splits quoted arguments', () => {
    expect(splitArgs('"a b" c  "d"')).toEqual(['a b', 'c', 'd'])
  })
  it('matches ssh patterns case-insensitively', () => {
    expect(matchPattern('*.PROD', 'api.prod')).toBe(true)
    expect(matchPattern('app?', 'app10')).toBe(false)
  })
  it('parses jump specs', () => {
    expect(parseJump('[fe80::1]:22')).toEqual({ host: 'fe80::1', user: undefined, port: 22 })
    expect(parseJump('u@h:99999')).toBeNull()
  })
})
