import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { utils } from 'ssh2'
import type { z } from 'zod'
import type { AuthType } from '../../shared/hosts'
import { HostInputSchema } from '../../shared/hosts'
import { ForwardInputSchema } from '../../shared/forwards'
import type {
  ImportCandidate,
  ImportCommitSchema,
  ImportPreview,
  ImportSource,
  ImportSummary
} from '../../shared/import'
import type { ForwardsRepo } from '../db/forwards-repo'
import type { HostsRepo } from '../db/hosts-repo'
import type { KeysRepo } from '../keys/keys-repo'
import { KeyImportError, parsePrivateKey } from '../keys/parse'
import { hostKeyFingerprint } from '../ssh/hostkey'
import { parseHostsCsv } from './csv'
import { matchPattern, parseSshConfig } from './ssh-config'

const MAX_FILE_BYTES = 1024 * 1024
const PREVIEW_TTL_MS = 15 * 60_000

export interface ImportEnv {
  home: string
  localUser: string
  /** Ada SSH agent (SSH_AUTH_SOCK / pageant). */
  hasAgent: boolean
}

interface Stored {
  preview: ImportPreview
  timer: ReturnType<typeof setTimeout>
}

export class ImportError extends Error {}

/** Import host dari ~/.ssh/config atau CSV: preview dulu, lalu simpan yang dipilih. */
export class ImportService {
  private readonly previews = new Map<string, Stored>()

  constructor(
    private readonly hosts: HostsRepo,
    private readonly keys: KeysRepo,
    private readonly forwards: ForwardsRepo,
    private readonly env: ImportEnv
  ) {}

  defaultSshConfigPath(): string {
    return join(this.env.home, '.ssh', 'config')
  }

  previewSshConfig(path = this.defaultSshConfigPath()): ImportPreview {
    const text = readText(path)
    const parsed = parseSshConfig(
      text,
      { home: this.env.home, localUser: this.env.localUser, readInclude: (p) => readGlob(p) },
      basename(path)
    )
    const existingKeys = new Map(this.keys.list().map((k) => [k.fingerprint, k.label]))
    const keyInfo = new Map<string, ImportCandidate['key']>()
    const inspectKey = (path: string): ImportCandidate['key'] => {
      if (!keyInfo.has(path)) keyInfo.set(path, inspectKeyFile(path, existingKeys))
      return keyInfo.get(path)!
    }

    /** Key pertama yang ada (ssh mencoba berurutan); tanpa IdentityFile: agent, key default, atau password. */
    const chooseAuth = (
      identityFiles: string[]
    ): { authType: AuthType; key: ImportCandidate['key'] } => {
      const files = identityFiles.length
        ? identityFiles
        : this.env.hasAgent
          ? []
          : ['id_ed25519', 'id_ecdsa', 'id_rsa'].map((f) => join(this.env.home, '.ssh', f))
      for (const f of files) {
        const info = inspectKey(f)
        if (info && (info.status === 'ok' || info.status === 'encrypted'))
          return { authType: 'key', key: info }
      }
      const firstMissing = identityFiles.length ? inspectKey(identityFiles[0]!) : null
      return { authType: this.env.hasAgent ? 'agent' : 'password', key: firstMissing }
    }

    const candidates: ImportCandidate[] = []
    const byAlias = new Map<string, ImportCandidate>()
    for (const h of parsed.hosts) {
      const auth = chooseAuth(h.identityFiles)
      const c: ImportCandidate = {
        id: `cfg:${h.alias}`,
        origin: 'config',
        label: h.alias,
        hostname: h.hostname,
        port: h.port,
        username: h.user,
        ...auth,
        jumpCandidateId: null,
        jumpLabel: null,
        groupName: null,
        tags: [],
        forwards: h.forwards,
        duplicateOf: null,
        warnings: [...h.warnings]
      }
      if (auth.key && auth.key.status === 'missing' && h.identityFiles.length) {
        c.warnings.push(`IdentityFile ${auth.key.path} tidak ditemukan — memakai ${auth.authType}`)
      }
      candidates.push(c)
      byAlias.set(h.alias.toLowerCase(), c)
    }

    // ProxyJump: alias di config → tautkan; selain itu buat kandidat host jump tambahan.
    const synthetic = new Map<string, ImportCandidate>()
    parsed.hosts.forEach((h, i) => {
      if (!h.jump) return
      const c = candidates[i]!
      let jump = !h.jump.user && !h.jump.port ? byAlias.get(h.jump.host.toLowerCase()) : undefined
      if (!jump) {
        const user = h.jump.user ?? this.env.localUser
        const port = h.jump.port ?? 22
        const key = `${user}@${h.jump.host}:${port}`.toLowerCase()
        jump = synthetic.get(key)
        if (!jump) {
          jump = {
            id: `jump:${key}`,
            origin: 'jump',
            label: h.jump.host,
            hostname: h.jump.host,
            port,
            username: user,
            ...chooseAuth([]),
            jumpCandidateId: null,
            jumpLabel: null,
            groupName: null,
            tags: [],
            forwards: [],
            duplicateOf: null,
            warnings: ['Dibuat dari ProxyJump']
          }
          synthetic.set(key, jump)
        }
      }
      if (jump === c) return
      c.jumpCandidateId = jump.id
      c.jumpLabel = jump.label
    })
    candidates.push(...synthetic.values())

    // Shellport mendukung jump 1 level.
    const byId = new Map(candidates.map((c) => [c.id, c]))
    for (const c of candidates) {
      const j = c.jumpCandidateId ? byId.get(c.jumpCandidateId) : undefined
      if (j?.jumpCandidateId) {
        c.warnings.push(
          `Jump host ${j.label} juga memakai jump host — bertingkat belum didukung, jump tidak diatur`
        )
        c.jumpCandidateId = null
        c.jumpLabel = null
      }
    }

    return this.store('ssh-config', path, this.markDuplicates(candidates), parsed.warnings)
  }

  previewCsv(path: string): ImportPreview {
    const { hosts, errors } = parseHostsCsv(readText(path), this.env.localUser)
    const candidates = hosts.map((h): ImportCandidate => ({
      id: `csv:${h.row}`,
      origin: 'csv',
      label: h.label,
      hostname: h.hostname,
      port: h.port,
      username: h.username,
      authType: this.env.hasAgent ? 'agent' : 'password',
      key: null,
      jumpCandidateId: null,
      jumpLabel: null,
      groupName: h.group,
      tags: h.tags,
      forwards: [],
      duplicateOf: null,
      warnings: []
    }))
    return this.store('csv', path, this.markDuplicates(candidates), errors)
  }

  commit(input: z.output<typeof ImportCommitSchema>): ImportSummary {
    const stored = this.previews.get(input.token)
    if (!stored) throw new ImportError('Preview kedaluwarsa, ulangi import')
    const { preview } = stored
    const selected = new Set(input.selected)
    const summary: ImportSummary = {
      hosts: 0,
      keysImported: 0,
      keysReused: 0,
      forwards: 0,
      groups: 0,
      notes: []
    }

    const groups = new Map(this.hosts.listGroups().map((g) => [g.name.toLowerCase(), g.id]))
    const groupId = (name: string | null): string | null => {
      if (!name) return null
      const existing = groups.get(name.toLowerCase())
      if (existing) return existing
      const g = this.hosts.createGroup(name.slice(0, 60), null)
      groups.set(name.toLowerCase(), g.id)
      summary.groups++
      return g.id
    }

    const keyIds = new Map<string, string | null>()
    const keyFor = (c: ImportCandidate): string | null => {
      if (c.authType !== 'key' || !c.key) return null
      const k = c.key
      if (keyIds.has(k.path)) return keyIds.get(k.path)!
      let keyId: string | null = null
      const existing = k.fingerprint
        ? this.keys.list().find((x) => x.fingerprint === k.fingerprint)
        : undefined
      if (existing) {
        keyId = existing.id
        summary.keysReused++
      } else {
        try {
          const passphrase = input.passphrases[c.id] || undefined
          keyId = this.keys.import(basename(k.path), readText(k.path), passphrase).id
          summary.keysImported++
        } catch (e) {
          const why = e instanceof KeyImportError ? e.message.toLowerCase() : 'tidak bisa dibaca'
          summary.notes.push(`Key ${basename(k.path)} (${c.label}): ${why}`)
        }
      }
      keyIds.set(k.path, keyId)
      return keyId
    }

    // Host yang dipakai sebagai jump dibuat dulu agar host lain bisa ditautkan.
    const byId = new Map(preview.candidates.map((c) => [c.id, c]))
    const isJumpTarget = (c: ImportCandidate): boolean =>
      preview.candidates.some((x) => x.jumpCandidateId === c.id)
    const pending = preview.candidates
      .filter((c) => selected.has(c.id))
      .sort((a, b) => Number(isJumpTarget(b)) - Number(isJumpTarget(a)))
    const createdIds = new Map<string, string>()
    const existingByAddr = new Map(
      this.hosts.listHosts().map((h) => [addrKey(h.hostname, h.port, h.username), h.id])
    )

    for (const c of pending) {
      let authType = c.authType
      const keyId = keyFor(c)
      if (authType === 'key' && !keyId) authType = this.env.hasAgent ? 'agent' : 'password'

      let jumpHostId: string | null = null
      if (c.jumpCandidateId) {
        const j = byId.get(c.jumpCandidateId)!
        jumpHostId =
          createdIds.get(j.id) ??
          existingByAddr.get(addrKey(j.hostname, j.port, j.username)) ??
          null
        if (!jumpHostId)
          summary.notes.push(`${c.label}: jump host ${j.label} tidak diimpor — jump tidak diatur`)
      }

      const host = this.hosts.upsertHost(
        HostInputSchema.parse({
          label: c.label.slice(0, 100),
          hostname: c.hostname,
          port: c.port,
          username: c.username,
          authType,
          keyId: authType === 'key' ? keyId : null,
          jumpHostId,
          groupId: groupId(preview.source === 'csv' ? c.groupName : input.groupName),
          tags: c.tags,
          color: null
        })
      )
      createdIds.set(c.id, host.id)
      summary.hosts++

      for (const f of c.forwards) {
        const parsed = ForwardInputSchema.safeParse({
          hostId: host.id,
          label: `${c.label} ${f.type === 'local' ? 'L' : f.type === 'remote' ? 'R' : 'D'}${f.bindPort}`,
          ...f
        })
        if (parsed.success) {
          this.forwards.upsert(parsed.data)
          summary.forwards++
        }
      }
    }

    clearTimeout(stored.timer)
    this.previews.delete(input.token)
    return summary
  }

  clear(): void {
    for (const s of this.previews.values()) clearTimeout(s.timer)
    this.previews.clear()
  }

  // ── internal ─────────────────────────────────────────────────────────────

  private markDuplicates(candidates: ImportCandidate[]): ImportCandidate[] {
    const existing = new Map(
      this.hosts.listHosts().map((h) => [addrKey(h.hostname, h.port, h.username), h.label])
    )
    for (const c of candidates)
      c.duplicateOf = existing.get(addrKey(c.hostname, c.port, c.username)) ?? null
    return candidates
  }

  private store(
    source: ImportSource,
    path: string,
    candidates: ImportCandidate[],
    warnings: string[]
  ): ImportPreview {
    const token = randomUUID()
    const preview: ImportPreview = { token, source, path, candidates, warnings }
    this.previews.set(token, {
      preview,
      timer: setTimeout(() => this.previews.delete(token), PREVIEW_TTL_MS)
    })
    return preview
  }
}

const addrKey = (hostname: string, port: number, username: string): string =>
  `${username}@${hostname}:${port}`.toLowerCase()

function readText(path: string): string {
  let st
  try {
    st = statSync(path)
  } catch {
    throw new ImportError(`File tidak ditemukan: ${path}`)
  }
  if (!st.isFile()) throw new ImportError(`Bukan file: ${path}`)
  if (st.size > MAX_FILE_BYTES) throw new ImportError('File terlalu besar')
  return readFileSync(path, 'utf8')
}

/** Include dengan glob pada nama file (mis. conf.d/*.conf). */
function readGlob(pattern: string): { path: string; text: string }[] {
  const dir = dirname(pattern)
  const name = basename(pattern)
  if (!/[*?]/.test(name)) {
    return existsSync(pattern) && statSync(pattern).isFile()
      ? [{ path: pattern, text: readText(pattern) }]
      : []
  }
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((f) => matchPattern(name, f))
    .sort()
    .map((f) => join(dir, f))
    .filter((p) => statSync(p).isFile())
    .map((p) => ({ path: p, text: readText(p) }))
}

/** Status key tanpa menyimpan isinya; fingerprint dari .pub bila key terenkripsi. */
function inspectKeyFile(
  path: string,
  existing: Map<string, string>
): NonNullable<ImportCandidate['key']> {
  if (!existsSync(path)) return { path, status: 'missing' }
  let fingerprint: string | undefined
  let status: 'ok' | 'encrypted' | 'unsupported' = 'ok'
  try {
    fingerprint = parsePrivateKey(readText(path)).fingerprint
  } catch (e) {
    status =
      e instanceof KeyImportError && e.code === 'needs_passphrase' ? 'encrypted' : 'unsupported'
    if (status === 'encrypted' && existsSync(`${path}.pub`)) {
      const pub = utils.parseKey(readText(`${path}.pub`))
      const k = Array.isArray(pub) ? pub[0] : pub
      if (k && !(k instanceof Error)) fingerprint = hostKeyFingerprint(k.getPublicSSH())
    }
  }
  return {
    path,
    status,
    fingerprint,
    existingLabel: fingerprint ? existing.get(fingerprint) : undefined
  }
}
