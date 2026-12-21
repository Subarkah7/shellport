import { describe, expect, it } from 'vitest'
import { utils } from 'ssh2'
import { hostKeyFingerprint, hostKeyType } from '../../src/main/ssh/hostkey'
import { describeError } from '../../src/main/ssh/session-manager'

// Public key fixture (format OpenSSH) → blob mentah seperti yang dikirim server.
const PUB = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMtJSfMFNxoAs6FurOzXzbOWC4c4z8ym5ydHPd010Bz3 test'
const blob = Buffer.from(PUB.split(' ')[1]!, 'base64')

describe('host key helpers', () => {
  it('reads the key type from the blob', () => {
    expect(hostKeyType(blob)).toBe('ssh-ed25519')
  })

  it('matches the OpenSSH SHA256 fingerprint format', () => {
    // Nilai dari: ssh-keygen -lf tests/fixtures/ssh/test_ed25519.pub
    const parsed = utils.parseKey(PUB)
    expect(parsed).not.toBeInstanceOf(Error)
    expect(hostKeyFingerprint(blob)).toBe('SHA256:Ozlsro24RpslRZk02LU4v1jsf/uNcjpwVRQZw6ru5XY')
    expect(hostKeyFingerprint(blob)).not.toContain('=')
  })

  it('rejects malformed blobs', () => {
    expect(() => hostKeyType(Buffer.alloc(2))).toThrow()
    expect(() => hostKeyType(Buffer.from([0, 0, 0, 200, 1, 2]))).toThrow()
  })
})

describe('describeError', () => {
  const err = (props: Record<string, string>, msg = 'x'): Error =>
    Object.assign(new Error(msg), props)

  it('maps ssh2 and network errors to safe messages', () => {
    expect(describeError(err({ level: 'client-authentication' }))).toBe('Autentikasi gagal')
    expect(describeError(err({ level: 'client-timeout' }))).toBe('Timeout saat menghubungkan')
    expect(describeError(err({ code: 'ECONNREFUSED' }))).toMatch(/ditolak/)
    expect(describeError(err({ code: 'ENOTFOUND' }))).toBe('Hostname tidak ditemukan')
    expect(describeError(new Error('All configured authentication methods failed'))).toBe(
      'Koneksi gagal'
    )
    expect(describeError(new Error('Host denied (verification failed)'))).toBe('Host key ditolak')
    expect(describeError(new Error('Cannot parse privateKey: Unsupported key format'))).toMatch(
      /Private key/
    )
    expect(describeError('weird')).toBe('Koneksi gagal')
  })
})
