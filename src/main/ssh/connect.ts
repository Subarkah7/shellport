import { Client, type ClientChannel, type ConnectConfig } from 'ssh2'
import { describeError } from './errors'
import { SessionError, type ConnectTarget } from './target'

export type HostKeyCheck = (hostname: string, port: number, key: Buffer) => Promise<boolean>

/** Opsi ssh2 untuk sebuah target (auth, host key, keepalive). Dipakai terminal & SFTP. */
export function buildConnectConfig(
  target: ConnectTarget,
  verifyHostKey: HostKeyCheck,
  overrides: Partial<ConnectConfig> = {}
): ConnectConfig {
  return {
    host: target.hostname,
    port: target.port,
    username: target.username,
    readyTimeout: 20_000,
    keepaliveInterval: 15_000,
    keepaliveCountMax: 4,
    hostVerifier: (key: Buffer, verify: (valid: boolean) => void) => {
      verifyHostKey(target.hostname, target.port, key).then(verify, () => verify(false))
    },
    ...authConfig(target),
    ...overrides
  }
}

/** Server yang hanya menerima keyboard-interactive: jawab prompt dengan password. */
export function answerKeyboardInteractive(client: Client, target: ConnectTarget): void {
  const password = target.auth.type === 'password' ? target.auth.password : undefined
  client.on('keyboard-interactive', (_name, _instr, _lang, prompts, finish) => {
    finish(prompts.map(() => password ?? ''))
  })
}

/**
 * Buka koneksi SSH dan tunggu sampai siap (lewat jump host bila ada).
 * Host key KEDUA host diverifikasi lewat `verifyHostKey`. Melempar SessionError (pesan aman untuk UI).
 */
export async function connectClient(
  target: ConnectTarget,
  verifyHostKey: HostKeyCheck,
  overrides: Partial<ConnectConfig> = {}
): Promise<Client> {
  if (!target.jump) return connectDirect(target, verifyHostKey, overrides)

  const jumpLabel = `Jump host "${target.jump.label}"`
  let jumpClient: Client
  try {
    jumpClient = await connectDirect(target.jump, verifyHostKey, overrides)
  } catch (e) {
    throw new SessionError(`${jumpLabel}: ${e instanceof Error ? e.message : 'gagal'}`)
  }

  let sock: ClientChannel
  try {
    sock = await new Promise<ClientChannel>((resolve, reject) =>
      jumpClient.forwardOut('127.0.0.1', 0, target.hostname, target.port, (err, stream) =>
        err ? reject(err) : resolve(stream)
      )
    )
  } catch {
    jumpClient.end()
    throw new SessionError(
      `${jumpLabel} tidak bisa membuka koneksi ke ${target.hostname}:${target.port}`
    )
  }

  try {
    const client = await connectDirect(target, verifyHostKey, { ...overrides, sock })
    // Siklus hidup terikat: salah satu putus → keduanya ditutup.
    client.once('close', () => jumpClient.end())
    jumpClient.once('close', () => client.end())
    jumpClient.on('error', () => client.end())
    return client
  } catch (e) {
    jumpClient.end()
    throw e
  }
}

function connectDirect(
  target: ConnectTarget,
  verifyHostKey: HostKeyCheck,
  overrides: Partial<ConnectConfig>
): Promise<Client> {
  return new Promise((resolve, reject) => {
    const client = new Client()
    answerKeyboardInteractive(client, target)
    const onError = (err: unknown): void => {
      client.end()
      reject(new SessionError(describeError(err)))
    }
    client.once('ready', () => {
      client.off('error', onError)
      resolve(client)
    })
    client.once('error', onError)
    try {
      client.connect(buildConnectConfig(target, verifyHostKey, overrides))
    } catch (e) {
      onError(e)
    }
  })
}

function authConfig(target: ConnectTarget): Partial<ConnectConfig> {
  switch (target.auth.type) {
    case 'password':
      return { password: target.auth.password, tryKeyboard: true }
    case 'key':
      return { privateKey: target.auth.privateKey, passphrase: target.auth.passphrase }
    case 'agent':
      return { agent: target.auth.agent }
  }
}
