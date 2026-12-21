import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_LOG_BYTES, initLog, logError, logInfo, redact } from '../../src/main/log'

describe('redact', () => {
  it('removes private key blocks', () => {
    const key =
      '-----BEGIN OPENSSH PRIVATE KEY-----\nAAAAB3Nza\nC1lZDI1\n-----END OPENSSH PRIVATE KEY-----'
    expect(redact(`failed: ${key} done`)).toBe('failed: [REDACTED PRIVATE KEY] done')
    expect(redact('-----BEGIN RSA PRIVATE KEY-----\ntruncated')).toBe('[REDACTED PRIVATE KEY]')
  })

  it('masks sensitive key/value pairs in JSON and text', () => {
    expect(redact('{"username":"root","password":"s3cr\\"et","port":22}')).toBe(
      '{"username":"root","password":[REDACTED],"port":22}'
    )
    expect(redact("passphrase='abc def' privateKey: xyz token=123")).toBe(
      'passphrase=[REDACTED] privateKey: [REDACTED] token=[REDACTED]'
    )
  })

  it('hides vault ciphertext', () => {
    expect(redact('enc v1:aGVsbG8=:dGFn:Y2lwaGVy end')).toBe('enc [ENCRYPTED] end')
  })

  it('leaves ordinary text alone', () => {
    expect(redact('Koneksi ditolak ke 10.0.0.5:22')).toBe('Koneksi ditolak ke 10.0.0.5:22')
  })
})

describe('log file', () => {
  let dir: string
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('writes redacted lines and rotates past the size limit', () => {
    dir = mkdtempSync(join(tmpdir(), 'shellport-log-'))
    const file = initLog(dir)
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    logInfo('test', 'hello')
    logError('ipc', new Error('bad password=hunter2'))
    stderr.mockRestore()
    const text = readFileSync(file, 'utf8')
    expect(text).toMatch(/INFO \[test\] hello/)
    expect(text).toMatch(/ERROR \[ipc\] Error: bad password=\[REDACTED\]/)
    expect(text).not.toContain('hunter2')
    expect(existsSync(`${file}.1`)).toBe(false)

    writeFileSync(file, 'x'.repeat(MAX_LOG_BYTES + 1))
    logInfo('test', 'after rotate')
    expect(existsSync(`${file}.1`)).toBe(true)
    expect(readFileSync(file, 'utf8')).toMatch(/after rotate/)
  })
})
