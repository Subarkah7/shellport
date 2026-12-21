/**
 * Parser `ssh_config` (subset OpenSSH yang relevan untuk import):
 * Host (pola, wildcard, negasi), Include, HostName (%h), User, Port, IdentityFile,
 * ProxyJump, LocalForward/RemoteForward/DynamicForward. `Match` dilewati dengan peringatan.
 * Semantik OpenSSH: untuk tiap alias, nilai PERTAMA yang ditemukan berlaku; IdentityFile dan
 * *Forward bersifat kumulatif; Include diproses seolah isinya ditulis di tempat itu.
 */

export interface ParsedForward {
  type: 'local' | 'remote' | 'dynamic'
  bindAddress: string
  bindPort: number
  destHost: string | null
  destPort: number | null
}

export interface ParsedJump {
  host: string
  user?: string
  port?: number
}

export interface ParsedHost {
  alias: string
  hostname: string
  port: number
  user: string
  identityFiles: string[]
  jump?: ParsedJump
  forwards: ParsedForward[]
  warnings: string[]
}

export interface ParseOptions {
  home: string
  localUser: string
  /** Baca file Include (path absolut, boleh glob `*`/`?` pada nama file). null = tidak ada. */
  readInclude?: (pattern: string) => { path: string; text: string }[]
}

export interface ParseResult {
  hosts: ParsedHost[]
  warnings: string[]
}

interface Line {
  keyword: string
  args: string[]
  /** "file:baris" untuk pesan peringatan. */
  where: string
}

const MAX_INCLUDE_DEPTH = 16

/** Pecah argumen dengan dukungan tanda kutip ganda. */
export function splitArgs(rest: string): string[] {
  const out: string[] = []
  const re = /"([^"]*)"|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(rest))) out.push(m[1] ?? m[2]!)
  return out
}

function tokenize(
  text: string,
  file: string,
  opts: ParseOptions,
  depth: number,
  warnings: string[]
): Line[] {
  const lines: Line[] = []
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim()
    if (!line || line.startsWith('#')) return
    const m = /^(\S+?)(?:\s*=\s*|\s+)(.*)$/.exec(line)
    if (!m) return
    const keyword = m[1]!.toLowerCase()
    const args = splitArgs(m[2]!.replace(/\s+#.*$/, ''))
    const where = `${file}:${i + 1}`
    if (keyword === 'include') {
      if (depth >= MAX_INCLUDE_DEPTH) {
        warnings.push(`${where}: Include terlalu dalam, dilewati`)
        return
      }
      for (const arg of args) {
        const pattern = expandTilde(arg, opts.home)
        const abs = pattern.startsWith('/') ? pattern : `${opts.home}/.ssh/${pattern}`
        const files = opts.readInclude?.(abs) ?? []
        if (files.length === 0) warnings.push(`${where}: Include ${arg} tidak ditemukan`)
        for (const f of files) lines.push(...tokenize(f.text, f.path, opts, depth + 1, warnings))
      }
      return
    }
    lines.push({ keyword, args, where })
  })
  return lines
}

function expandTilde(p: string, home: string): string {
  return p === '~' ? home : p.startsWith('~/') ? `${home}/${p.slice(2)}` : p
}

/** Pola gaya ssh: `*` dan `?`, cocok penuh, tidak peka huruf besar/kecil. */
export function matchPattern(pattern: string, value: string): boolean {
  const re = new RegExp(
    '^' +
      pattern
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*')
        .replace(/\?/g, '.') +
      '$',
    'i'
  )
  return re.test(value)
}

function blockMatches(patterns: string[], alias: string): boolean {
  let matched = false
  for (const p of patterns) {
    if (p.startsWith('!')) {
      if (matchPattern(p.slice(1), alias)) return false
    } else if (matchPattern(p, alias)) {
      matched = true
    }
  }
  return matched
}

const isConcrete = (p: string): boolean => !p.startsWith('!') && !/[*?]/.test(p)

function parsePort(v: string | undefined): number | null {
  const n = Number(v)
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null
}

/** "[bind:]port" → alamat & port (IPv6 dalam kurung siku). */
function parseListen(spec: string): { bindAddress: string; bindPort: number } | null {
  const m = /^(?:\[([^\]]+)\]:|([^:]+):)?(\d+)$/.exec(spec)
  if (!m) return null
  const port = parsePort(m[3])
  if (!port) return null
  const addr = m[1] ?? m[2]
  return { bindAddress: addr && addr !== '*' ? addr : '127.0.0.1', bindPort: port }
}

/** "host:port" atau "[v6]:port". */
function parseDest(spec: string): { host: string; port: number } | null {
  const m = /^(?:\[([^\]]+)\]|([^:]+)):(\d+)$/.exec(spec)
  const port = m ? parsePort(m[3]) : null
  return m && port ? { host: (m[1] ?? m[2])!, port } : null
}

function parseForward(keyword: string, args: string[]): ParsedForward | null {
  if (keyword === 'dynamicforward') {
    const l = args[0] ? parseListen(args[0]) : null
    return l ? { type: 'dynamic', ...l, destHost: null, destPort: null } : null
  }
  // "LocalForward 8080 db:5432" atau "LocalForward 8080:db:5432"? OpenSSH: dua argumen.
  const l = args[0] ? parseListen(args[0]) : null
  const d = args[1] ? parseDest(args[1]) : null
  if (!l || !d) return null
  return {
    type: keyword === 'localforward' ? 'local' : 'remote',
    ...l,
    destHost: d.host,
    destPort: d.port
  }
}

/** "[user@]host[:port]" → bagian-bagiannya. */
export function parseJump(spec: string): ParsedJump | null {
  const m = /^(?:([^@]+)@)?(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(spec.trim())
  if (!m) return null
  const port = m[3] ? parsePort(m[3]) : undefined
  if (port === null) return null
  return { user: m[1], host: m[2]!.replace(/^\[|\]$/g, ''), port }
}

export function parseSshConfig(text: string, opts: ParseOptions, file = 'config'): ParseResult {
  const warnings: string[] = []
  const lines = tokenize(text, file, opts, 0, warnings)

  // Kelompokkan ke blok: [] = global (sebelum Host pertama), Host patterns, atau Match (dilewati).
  interface Block {
    patterns: string[] | 'global' | 'match'
    lines: Line[]
  }
  const blocks: Block[] = [{ patterns: 'global', lines: [] }]
  const aliases: string[] = []
  for (const line of lines) {
    if (line.keyword === 'host') {
      blocks.push({ patterns: line.args, lines: [] })
      for (const p of line.args) if (isConcrete(p) && !aliases.includes(p)) aliases.push(p)
    } else if (line.keyword === 'match') {
      warnings.push(`${line.where}: blok Match tidak didukung, dilewati`)
      blocks.push({ patterns: 'match', lines: [] })
    } else {
      blocks[blocks.length - 1]!.lines.push(line)
    }
  }

  const hosts = aliases.map((alias): ParsedHost => {
    const single = new Map<string, string[]>()
    const identityFiles: string[] = []
    const forwards: ParsedForward[] = []
    const hostWarnings: string[] = []
    for (const b of blocks) {
      if (b.patterns === 'match') continue
      if (b.patterns !== 'global' && !blockMatches(b.patterns, alias)) continue
      for (const l of b.lines) {
        if (l.keyword === 'identityfile') {
          if (l.args[0]) identityFiles.push(l.args[0])
        } else if (/^(local|remote|dynamic)forward$/.test(l.keyword)) {
          const f = parseForward(l.keyword, l.args)
          if (f) forwards.push(f)
          else hostWarnings.push(`${l.where}: ${l.keyword} tidak bisa dibaca`)
        } else if (!single.has(l.keyword)) {
          single.set(l.keyword, l.args)
        }
      }
    }

    const user = single.get('user')?.[0] ?? opts.localUser
    const rawHostname = single.get('hostname')?.[0] ?? alias
    const hostname = rawHostname.replace(/%h/g, alias).replace(/%%/g, '%')
    const portArg = single.get('port')?.[0]
    let port = 22
    if (portArg !== undefined) {
      const p = parsePort(portArg)
      if (p) port = p
      else hostWarnings.push(`Port "${portArg}" tidak valid, dipakai 22`)
    }

    const expand = (p: string): string =>
      expandTilde(p, opts.home)
        .replace(/%d/g, opts.home)
        .replace(/%u/g, opts.localUser)
        .replace(/%h/g, hostname)
        .replace(/%r/g, user)
        .replace(/%n/g, alias)
        .replace(/%%/g, '%')

    let jump: ParsedJump | undefined
    const pj = single.get('proxyjump')?.[0]
    if (pj && pj.toLowerCase() !== 'none') {
      const hops = pj.split(',')
      if (hops.length > 1) {
        hostWarnings.push(`ProxyJump bertingkat (${pj}) belum didukung — jump host tidak diatur`)
      } else {
        const parsed = parseJump(hops[0]!)
        if (parsed) jump = parsed
        else hostWarnings.push(`ProxyJump "${pj}" tidak bisa dibaca`)
      }
    }
    if (single.has('proxycommand') && !jump) {
      hostWarnings.push('ProxyCommand tidak didukung — pakai ProxyJump')
    }

    return {
      alias,
      hostname,
      port,
      user,
      identityFiles: identityFiles.filter((f) => f.toLowerCase() !== 'none').map(expand),
      jump,
      forwards,
      warnings: hostWarnings
    }
  })

  return { hosts, warnings }
}
