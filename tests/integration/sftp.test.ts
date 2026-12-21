import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { DbHandle } from '../../src/main/db/client'
import { HostsRepo } from '../../src/main/db/hosts-repo'
import { SftpManager } from '../../src/main/sftp/sftp-manager'
import { HostKeyVerifier, KnownHostsRepo } from '../../src/main/ssh/hostkey'
import { resolveTarget } from '../../src/main/ssh/target'
import { Vault } from '../../src/main/vault/vault'
import type { SftpStatus, TransferInfo } from '../../src/shared/sftp'
import { FAST_ARGON2, memoryDb } from '../helpers/db'
import { serverReachable, TEST_SSH } from '../helpers/ssh'

let h: DbHandle
let manager: SftpManager
let hostId: string
let sftpId: string
let home: string
let localDir: string
let remoteBase: string
const transfers = new Map<string, TransferInfo[]>()
const statuses: SftpStatus[] = []

const latest = (id: string): TransferInfo | undefined => transfers.get(id)?.at(-1)
async function waitFor(pred: () => boolean, ms = 30_000): Promise<void> {
  const t0 = Date.now()
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 50))
  }
}
const done = (ids: string[]): boolean =>
  ids.every((id) => ['done', 'error', 'canceled'].includes(latest(id)?.status ?? ''))

async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

beforeAll(async () => {
  if (!(await serverReachable())) throw new Error('Server uji SSH tidak jalan: npm run test:ssh:up')
})

beforeEach(async () => {
  h = memoryDb()
  const vault = new Vault(h.db, FAST_ARGON2)
  await vault.setup('integration-test')
  const hosts = new HostsRepo(h.db, vault)
  hostId = hosts.upsertHost({
    label: 'docker',
    hostname: TEST_SSH.hostname,
    port: TEST_SSH.port,
    username: TEST_SSH.username,
    authType: 'password',
    password: TEST_SSH.password,
    keyId: null,
    jumpHostId: null,
    groupId: null,
    tags: [],
    color: null
  }).id
  const verifier = new HostKeyVerifier(new KnownHostsRepo(h.db), async () => true)
  transfers.clear()
  statuses.length = 0
  manager = new SftpManager({
    events: {
      status: (_id, s) => statuses.push(s),
      transfer: (_id, info) => transfers.set(info.id, [...(transfers.get(info.id) ?? []), info])
    },
    resolveTarget: (id, pw) => resolveTarget(h.db, vault, id, pw),
    verifyHostKey: (_sid, host, port, key) => verifier.verify(_sid, host, port, key)
  })
  sftpId = randomUUID()
  home = (await manager.open(sftpId, hostId)).home
  remoteBase = `${home}/sftp-it-${randomUUID().slice(0, 8)}`
  await manager.mkdir(sftpId, home, remoteBase.split('/').pop()!)
  localDir = await mkdtemp(join(tmpdir(), 'shellport-sftp-'))
})

afterEach(async () => {
  try {
    await manager.remove(sftpId, [remoteBase])
  } catch {
    /* sudah terhapus */
  }
  manager.closeAll()
  h.close()
  await rm(localDir, { recursive: true, force: true })
})

describe('SFTP against the Docker test server', () => {
  it('connects, reports status, and resolves the home directory', () => {
    expect(statuses.map((s) => s.status)).toEqual(['connecting', 'connected'])
    expect(home).toBe('/config')
  })

  it('lists, creates, renames, and deletes (recursively)', async () => {
    const sub = await manager.mkdir(sftpId, remoteBase, 'folder A')
    await manager.mkdir(sftpId, sub, 'nested')
    const src = join(localDir, 'hello.txt')
    await writeFile(src, 'halo sftp')
    const [t] = await manager.upload(sftpId, [src], sub)
    await waitFor(() => done([t!.id]))

    let list = await manager.list(sftpId, sub)
    expect(list.map((e) => [e.name, e.kind])).toEqual([
      ['nested', 'dir'],
      ['hello.txt', 'file']
    ])
    expect(list[1]).toMatchObject({ size: 9, permissions: expect.stringMatching(/^-rw/) })
    expect(list[0]!.permissions).toMatch(/^d/)

    await manager.rename(sftpId, `${sub}/hello.txt`, 'renamed.txt')
    list = await manager.list(sftpId, sub)
    expect(list.map((e) => e.name)).toContain('renamed.txt')

    await manager.remove(sftpId, [sub])
    expect((await manager.list(sftpId, remoteBase)).map((e) => e.name)).not.toContain('folder A')
  })

  it('uploads and downloads whole folders recursively', async () => {
    const tree = join(localDir, 'proj')
    await mkdir(join(tree, 'src', 'deep'), { recursive: true })
    await writeFile(join(tree, 'README.md'), '# readme')
    await writeFile(join(tree, 'src', 'a.ts'), 'export const a = 1')
    await writeFile(join(tree, 'src', 'deep', 'b.bin'), randomBytes(200_000))

    const up = await manager.upload(sftpId, [tree], remoteBase)
    expect(up).toHaveLength(3)
    await waitFor(() => done(up.map((t) => t.id)))
    expect(up.every((t) => latest(t.id)?.status === 'done')).toBe(true)

    const back = join(localDir, 'back')
    await mkdir(back)
    const down = await manager.download(sftpId, [`${remoteBase}/proj`], back)
    await waitFor(() => done(down.map((t) => t.id)))
    expect(await readFile(join(back, 'proj', 'src', 'a.ts'), 'utf8')).toBe('export const a = 1')
    expect(await sha256(join(back, 'proj', 'src', 'deep', 'b.bin'))).toBe(
      await sha256(join(tree, 'src', 'deep', 'b.bin'))
    )
  })

  it('runs at most 2 transfers at a time', async () => {
    const files = await Promise.all(
      Array.from({ length: 5 }, async (_, i) => {
        const p = join(localDir, `f${i}.bin`)
        await writeFile(p, randomBytes(3_000_000))
        return p
      })
    )
    let maxRunning = 0
    const ts = await manager.upload(sftpId, files, remoteBase)
    await waitFor(() => {
      const running = ts.filter((t) => latest(t.id)?.status === 'running').length
      maxRunning = Math.max(maxRunning, running)
      return done(ts.map((t) => t.id))
    })
    expect(maxRunning).toBeLessThanOrEqual(2)
    expect(ts.every((t) => latest(t.id)?.status === 'done')).toBe(true)
  })

  it('cancels a running download and removes the partial file', async () => {
    const big = join(localDir, 'big.bin')
    await writeFile(big, randomBytes(64 * 1024 * 1024))
    const [up] = await manager.upload(sftpId, [big], remoteBase)
    await waitFor(() => done([up!.id]))

    const dest = join(localDir, 'dl')
    await mkdir(dest)
    const [down] = await manager.download(sftpId, [`${remoteBase}/big.bin`], dest)
    await waitFor(
      () => latest(down!.id)?.status === 'running' && (latest(down!.id)?.transferred ?? 0) > 0
    )
    manager.cancel(down!.id)
    await waitFor(() => done([down!.id]))
    expect(latest(down!.id)?.status).toBe('canceled')
    expect(existsSync(join(dest, 'big.bin'))).toBe(false)
  })

  describe('1 GB file', () => {
    const GB = 1024 * 1024 * 1024
    let bigFile: string
    let bigHash: string

    beforeAll(async () => {
      bigFile = join(tmpdir(), `shellport-1gb-${randomUUID().slice(0, 8)}.bin`)
      const hash = createHash('sha256')
      const out = createWriteStream(bigFile)
      const chunk = randomBytes(4 * 1024 * 1024) // diulang dengan variasi agar tidak seragam
      for (let i = 0; i < GB / chunk.length; i++) {
        chunk.writeUInt32BE(i, 0)
        hash.update(chunk)
        if (!out.write(chunk)) await new Promise<void>((r) => out.once('drain', () => r()))
      }
      await new Promise<void>((r) => out.end(() => r()))
      bigHash = hash.digest('hex')
    }, 120_000)

    afterAll(async () => {
      await rm(bigFile, { force: true })
    })

    it('uploads and downloads 1 GB intact without growing memory', async () => {
      global.gc?.()
      const baseline = process.memoryUsage().rss
      let peak = baseline
      const mem0 = process.memoryUsage()
      let peakHeap = mem0.heapUsed
      let peakAb = mem0.arrayBuffers
      const sampler = setInterval(() => {
        const m = process.memoryUsage()
        peak = Math.max(peak, m.rss)
        peakHeap = Math.max(peakHeap, m.heapUsed)
        peakAb = Math.max(peakAb, m.arrayBuffers)
      }, 100)

      const t0 = Date.now()
      const [up] = await manager.upload(sftpId, [bigFile], remoteBase)
      await waitFor(() => done([up!.id]), 600_000)
      const upSecs = (Date.now() - t0) / 1000
      expect(latest(up!.id)?.status).toBe('done')
      // progress dilaporkan bertahap, bukan hanya di akhir
      const progressEvents = transfers.get(up!.id)!.filter((t) => t.status === 'running').length
      expect(progressEvents).toBeGreaterThan(5)

      const dest = join(localDir, 'dl')
      await mkdir(dest)
      const t1 = Date.now()
      const [down] = await manager.download(
        sftpId,
        [`${remoteBase}/${bigFile.split('/').pop()}`],
        dest
      )
      await waitFor(() => done([down!.id]), 600_000)
      const downSecs = (Date.now() - t1) / 1000
      clearInterval(sampler)

      expect(latest(down!.id)?.status).toBe('done')
      const got = join(dest, bigFile.split('/').pop()!)
      expect((await stat(got)).size).toBe(GB)
      expect(await sha256(got)).toBe(bigHash)

      const growthMb = (peak - baseline) / 1024 / 1024
      console.log(
        `1 GB: upload ${upSecs.toFixed(1)}s (${(1024 / upSecs).toFixed(0)} MB/s), ` +
          `download ${downSecs.toFixed(1)}s (${(1024 / downSecs).toFixed(0)} MB/s), ` +
          `RSS growth ${growthMb.toFixed(0)} MB (heap +${((peakHeap - mem0.heapUsed) / 1048576).toFixed(0)} MB, ` +
          `buffers +${((peakAb - mem0.arrayBuffers) / 1048576).toFixed(0)} MB)`
      )
      // Batas tetap (buffer jaringan ssh2 + allocator), jauh di bawah ukuran file 1 GB:
      // membuktikan data di-stream, bukan dimuat utuh ke memori.
      expect(growthMb).toBeLessThan(200)
    }, 900_000)
  })
})
