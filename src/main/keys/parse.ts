import { createPrivateKey, createPublicKey, randomBytes, type KeyObject } from 'node:crypto'
import { utils, type ParsedKey } from 'ssh2'
import type { KeyImportErrorCode } from '../../shared/keys'
import { hostKeyFingerprint } from '../ssh/hostkey'

export class KeyImportError extends Error {
  constructor(
    readonly code: KeyImportErrorCode,
    message: string
  ) {
    super(message)
  }
}

/** Private key yang sudah tervalidasi, siap disimpan di vault. */
export interface ParsedPrivateKey {
  /** Teks key yang disimpan (bisa hasil konversi PKCS#8 → format yang dipahami ssh2). */
  privateKey: string
  /** Passphrase yang tetap dibutuhkan untuk `privateKey` (undefined jika tidak terenkripsi). */
  passphrase?: string
  /** 'ed25519' | 'rsa-4096' | 'ecdsa-p256' | ... */
  type: string
  /** Format OpenSSH: `<algo> <base64> <comment>` */
  publicKey: string
  fingerprint: string
  comment: string
}

const MAX_KEY_LENGTH = 64 * 1024

/**
 * Validasi dan normalisasi private key (OpenSSH, PEM PKCS#1/SEC1, PKCS#8, PPK).
 * Melempar KeyImportError dengan kode yang bisa ditindaklanjuti UI.
 */
export function parsePrivateKey(text: string, passphrase?: string): ParsedPrivateKey {
  const trimmed = text.trim()
  if (!trimmed) throw new KeyImportError('invalid', 'Key kosong')
  if (trimmed.length > MAX_KEY_LENGTH)
    throw new KeyImportError('invalid', 'File terlalu besar untuk sebuah key')
  const pass = passphrase || undefined

  let source = trimmed + '\n'
  let effectivePassphrase = pass
  if (/-----BEGIN (ENCRYPTED )?PRIVATE KEY-----/.test(trimmed)) {
    // PKCS#8 tidak didukung ssh2: konversi dulu (passphrase hanya dipakai untuk membuka).
    source = convertPkcs8(trimmed, pass)
    effectivePassphrase = undefined
  }

  const result = utils.parseKey(source, effectivePassphrase)
  if (result instanceof Error) throw mapParseError(result)
  const key = Array.isArray(result) ? result[0] : result
  if (!key) throw new KeyImportError('unsupported', 'Format key tidak dikenali')
  if (!key.isPrivateKey()) {
    throw new KeyImportError('public_key', 'Ini public key. Yang dibutuhkan adalah private key.')
  }
  if (key.type.startsWith('sk-')) {
    throw new KeyImportError('unsupported', 'Hardware key (FIDO/security key) belum didukung')
  }

  const blob = key.getPublicSSH()
  const comment = key.comment || ''
  return {
    privateKey: source,
    passphrase: effectivePassphrase,
    type: displayType(key),
    publicKey: `${key.type} ${blob.toString('base64')}${comment ? ' ' + comment : ''}`,
    fingerprint: hostKeyFingerprint(blob),
    comment
  }
}

/** Cek apakah key terenkripsi (butuh passphrase) tanpa melempar error lain. */
export function needsPassphrase(text: string): boolean {
  try {
    parsePrivateKey(text)
    return false
  } catch (e) {
    return e instanceof KeyImportError && e.code === 'needs_passphrase'
  }
}

export type GeneratedKeyType = 'ed25519' | 'rsa'

/** Generate key pair baru (format OpenSSH, tanpa passphrase — disimpan terenkripsi di vault). */
export function generatePrivateKey(
  type: GeneratedKeyType,
  comment: string
): Promise<ParsedPrivateKey> {
  return new Promise((resolve, reject) => {
    const opts = type === 'rsa' ? { bits: 4096, comment } : { comment }
    utils.generateKeyPair(type, opts, (err, keys) => {
      if (err) return reject(err)
      try {
        resolve(parsePrivateKey(keys.private))
      } catch (e) {
        reject(e)
      }
    })
  })
}

// ── internal ─────────────────────────────────────────────────────────────────

function mapParseError(err: Error): KeyImportError {
  const msg = err.message
  if (/no passphrase given/i.test(msg)) {
    return new KeyImportError('needs_passphrase', 'Key ini terenkripsi. Masukkan passphrase.')
  }
  if (/passphrase|integrity check failed/i.test(msg)) {
    return new KeyImportError('bad_passphrase', 'Passphrase salah')
  }
  return new KeyImportError('unsupported', 'Format key tidak dikenali atau tidak didukung')
}

function displayType(key: ParsedKey): string {
  switch (key.type) {
    case 'ssh-ed25519':
      return 'ed25519'
    case 'ssh-rsa': {
      const bits = createPublicKey(key.getPublicPEM()).asymmetricKeyDetails?.modulusLength
      return bits ? `rsa-${bits}` : 'rsa'
    }
    case 'ecdsa-sha2-nistp256':
      return 'ecdsa-p256'
    case 'ecdsa-sha2-nistp384':
      return 'ecdsa-p384'
    case 'ecdsa-sha2-nistp521':
      return 'ecdsa-p521'
    default:
      return key.type
  }
}

function convertPkcs8(pem: string, passphrase?: string): string {
  let keyObj: KeyObject
  try {
    keyObj = createPrivateKey({ key: pem, format: 'pem', passphrase })
  } catch (e) {
    const msg = e instanceof Error ? e.message : ''
    if (/ENCRYPTED/.test(pem) && !passphrase) {
      throw new KeyImportError('needs_passphrase', 'Key ini terenkripsi. Masukkan passphrase.')
    }
    if (/ENCRYPTED/.test(pem) || /bad decrypt|passphrase/i.test(msg)) {
      throw new KeyImportError('bad_passphrase', 'Passphrase salah')
    }
    throw new KeyImportError('unsupported', 'Format key tidak dikenali atau tidak didukung')
  }
  switch (keyObj.asymmetricKeyType) {
    case 'rsa':
      return keyObj.export({ type: 'pkcs1', format: 'pem' }).toString()
    case 'ec':
      return keyObj.export({ type: 'sec1', format: 'pem' }).toString()
    case 'ed25519':
      return ed25519ToOpenSsh(keyObj)
    default:
      throw new KeyImportError('unsupported', `Tipe key ${keyObj.asymmetricKeyType} tidak didukung`)
  }
}

/** Bangun format `openssh-key-v1` (tanpa enkripsi) dari KeyObject ed25519. */
function ed25519ToOpenSsh(keyObj: KeyObject): string {
  const jwk = keyObj.export({ format: 'jwk' })
  if (!jwk.d || !jwk.x) throw new KeyImportError('unsupported', 'Key ed25519 tidak valid')
  const seed = Buffer.from(jwk.d, 'base64url')
  const pub = Buffer.from(jwk.x, 'base64url')

  const u32 = (n: number): Buffer => {
    const b = Buffer.alloc(4)
    b.writeUInt32BE(n)
    return b
  }
  const str = (b: Buffer | string): Buffer => {
    const buf = typeof b === 'string' ? Buffer.from(b) : b
    return Buffer.concat([u32(buf.length), buf])
  }

  const pubBlob = Buffer.concat([str('ssh-ed25519'), str(pub)])
  const check = randomBytes(4)
  let priv = Buffer.concat([
    check,
    check,
    str('ssh-ed25519'),
    str(pub),
    str(Buffer.concat([seed, pub])),
    str('')
  ])
  const pad = (8 - (priv.length % 8)) % 8
  priv = Buffer.concat([priv, Buffer.from(Array.from({ length: pad }, (_, i) => i + 1))])

  const body = Buffer.concat([
    Buffer.from('openssh-key-v1\0'),
    str('none'),
    str('none'),
    str(''),
    u32(1),
    str(pubBlob),
    str(priv)
  ])
  const b64 = body.toString('base64').replace(/.{1,70}/g, '$&\n')
  return `-----BEGIN OPENSSH PRIVATE KEY-----\n${b64}-----END OPENSSH PRIVATE KEY-----\n`
}
