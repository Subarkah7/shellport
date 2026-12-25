import { randomBytes } from 'node:crypto'
import type { DbHandle } from '../../src/main/db/client'
import { ForwardsRepo } from '../../src/main/db/forwards-repo'
import { HostsRepo } from '../../src/main/db/hosts-repo'
import { SnippetsRepo } from '../../src/main/db/snippets-repo'
import { KeysRepo } from '../../src/main/keys/keys-repo'
import { KnownHostsRepo } from '../../src/main/ssh/hostkey'
import { SyncEngine } from '../../src/main/sync/sync-engine'
import { decrypt, encrypt } from '../../src/main/vault/crypto'
import type {
  PullResponse,
  PushRecord,
  PushResponse,
  SyncRecord,
  SyncTransport
} from '../../src/shared/sync'
import { memoryDb } from './db'

/**
 * Server sync palsu (in-memory) dengan semantik yang sama seperti rencana server M12:
 * rev monoton per akun, satu versi terbaru per record, push ditolak bila baseRev usang.
 */
export class FakeSyncServer {
  rev = 0
  readonly records = new Map<string, SyncRecord>()
  /** Semua record yang pernah diterima (untuk memeriksa isi envelope). */
  readonly received: PushRecord[] = []
  pageSize = 50

  transport(): SyncTransport {
    return {
      pull: async (since) => this.pull(since),
      push: async (records) => this.push(records)
    }
  }

  pull(since: number): PullResponse {
    const all = [...this.records.values()]
      .filter((r) => r.rev > since)
      .sort((a, b) => a.rev - b.rev)
    const page = all.slice(0, this.pageSize)
    return {
      records: page.map((r) => ({ ...r })),
      cursor: page.length ? page[page.length - 1]!.rev : since,
      hasMore: all.length > page.length
    }
  }

  push(records: PushRecord[]): PushResponse {
    const res: PushResponse = { accepted: [], conflicts: [] }
    for (const r of records) {
      this.received.push(r)
      const k = `${r.type}\n${r.id}`
      const current = this.records.get(k)
      if ((current?.rev ?? 0) !== r.baseRev) {
        res.conflicts.push({ type: r.type, id: r.id })
        continue
      }
      const rev = ++this.rev
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- membuang field dari objek
      const { baseRev: _baseRev, ...rest } = r
      this.records.set(k, { ...rest, rev })
      res.accepted.push({ type: r.type, id: r.id, rev })
    }
    return res
  }
}

export interface Device {
  h: DbHandle
  box: { encrypt: (s: string) => string; decrypt: (s: string) => string; isUnlocked: () => boolean }
  hosts: HostsRepo
  keys: KeysRepo
  forwards: ForwardsRepo
  snippets: SnippetsRepo
  knownHosts: KnownHostsRepo
  engine: SyncEngine
  logs: string[]
  clock: { t: number }
}

/** Satu "perangkat": DB sendiri, kunci vault lokal sendiri, kunci akun (syncKey) bersama. */
export function makeDevice(
  server: { transport: () => SyncTransport },
  syncKey: Buffer,
  start = 1_000_000
): Device {
  const h = memoryDb()
  const localKey = randomBytes(32)
  const box = {
    encrypt: (s: string) => encrypt(localKey, s),
    decrypt: (s: string) => decrypt(localKey, s),
    isUnlocked: () => true
  }
  const logs: string[] = []
  const clock = { t: start }
  return {
    h,
    box,
    hosts: new HostsRepo(h.db, box),
    keys: new KeysRepo(h.db, box),
    forwards: new ForwardsRepo(h.db),
    snippets: new SnippetsRepo(h.db),
    knownHosts: new KnownHostsRepo(h.db),
    engine: new SyncEngine({
      db: h.db,
      vault: box,
      syncKey,
      transport: server.transport(),
      now: () => clock.t,
      log: (m) => logs.push(m)
    }),
    logs,
    clock
  }
}
