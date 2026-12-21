import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { createConnection } from 'node:net'
import type { SessionStatus } from '../../src/shared/session'
import { HostsRepo } from '../../src/main/db/hosts-repo'
import { sshKeys } from '../../src/main/db/schema'
import type { DbHandle } from '../../src/main/db/client'
import { HostKeyVerifier, KnownHostsRepo, type HostKeyRequest } from '../../src/main/ssh/hostkey'
import { SessionManager } from '../../src/main/ssh/session-manager'
import { resolveTarget } from '../../src/main/ssh/target'
import { Vault } from '../../src/main/vault/vault'
import { FAST_ARGON2, memoryDb } from './db'

export const TEST_SSH = {
  hostname: '127.0.0.1',
  port: 2222,
  username: 'shellport',
  password: 'shellport-test',
  privateKey: readFileSync(resolve(__dirname, '../fixtures/ssh/test_ed25519'), 'utf8')
}

let cliKey: string | null = null

/**
 * Path key fixture untuk klien `ssh` CLI. Git tidak menyimpan permission file (hasil checkout
 * biasanya 0644) dan `ssh` menolak private key yang bisa dibaca orang lain — jadi salin ke
 * folder sementara dengan mode 0600.
 */
export function sshCliKeyPath(): string {
  if (cliKey && existsSync(cliKey)) return cliKey
  const dir = mkdtempSync(join(tmpdir(), 'shellport-key-'))
  cliKey = join(dir, 'test_ed25519')
  copyFileSync(resolve(__dirname, '../fixtures/ssh/test_ed25519'), cliKey)
  chmodSync(cliKey, 0o600)
  return cliKey
}

export function serverReachable(): Promise<boolean> {
  return new Promise((res) => {
    const sock = createConnection({ host: TEST_SSH.hostname, port: TEST_SSH.port })
    sock.setTimeout(1000)
    sock.once('connect', () => (sock.destroy(), res(true)))
    sock.once('error', () => res(false))
    sock.once('timeout', () => (sock.destroy(), res(false)))
  })
}

/** Lingkungan lengkap: DB in-memory, vault terbuka, SessionManager, perekam event. */
export async function sshEnv(): Promise<{
  h: DbHandle
  vault: Vault
  hostsRepo: HostsRepo
  knownHosts: KnownHostsRepo
  manager: SessionManager
  prompts: HostKeyRequest[]
  setHostKeyAnswer: (accept: boolean) => void
  output: (sessionId: string) => string
  statuses: (sessionId: string) => SessionStatus[]
  waitFor: (
    sessionId: string,
    pred: (out: string, st: SessionStatus[]) => boolean,
    ms?: number
  ) => Promise<void>
  addKey: (privateKey: string, passphrase?: string) => string
}> {
  const h = memoryDb()
  const vault = new Vault(h.db, FAST_ARGON2)
  await vault.setup('integration-test')
  const hostsRepo = new HostsRepo(h.db, vault)
  const knownHosts = new KnownHostsRepo(h.db)
  const prompts: HostKeyRequest[] = []
  let answer = true
  const verifier = new HostKeyVerifier(knownHosts, async (req) => {
    prompts.push(req)
    return answer
  })
  const out = new Map<string, Buffer[]>()
  const st = new Map<string, SessionStatus[]>()
  const manager = new SessionManager({
    events: {
      data: (id, chunk) => out.set(id, [...(out.get(id) ?? []), chunk]),
      status: (id, s) => st.set(id, [...(st.get(id) ?? []), s])
    },
    resolveTarget: (hostId, pw) => resolveTarget(h.db, vault, hostId, pw),
    verifyHostKey: (sid, host, port, key) => verifier.verify(sid, host, port, key),
    onConnected: (hostId) => hostsRepo.touchConnected(hostId),
    connectOverrides: { readyTimeout: 10_000 }
  })
  const output = (id: string): string => Buffer.concat(out.get(id) ?? []).toString('utf8')
  const statuses = (id: string): SessionStatus[] => st.get(id) ?? []
  return {
    h,
    vault,
    hostsRepo,
    knownHosts,
    manager,
    prompts,
    setHostKeyAnswer: (a) => (answer = a),
    output,
    statuses,
    waitFor: async (id, pred, ms = 15_000) => {
      const start = Date.now()
      while (!pred(output(id), statuses(id))) {
        if (Date.now() - start > ms) {
          throw new Error(
            `timeout; status=${JSON.stringify(statuses(id))} output=${JSON.stringify(output(id).slice(-300))}`
          )
        }
        await new Promise((r) => setTimeout(r, 50))
      }
    },
    addKey: (privateKey, passphrase) => {
      const id = randomUUID()
      h.db
        .insert(sshKeys)
        .values({
          id,
          label: 'test',
          type: 'ed25519',
          publicKey: '',
          fingerprint: '',
          privateKeyEnc: vault.encrypt(privateKey),
          passphraseEnc: passphrase ? vault.encrypt(passphrase) : null
        })
        .run()
      return id
    }
  }
}

export const last = (s: SessionStatus[]): SessionStatus | undefined => s[s.length - 1]
