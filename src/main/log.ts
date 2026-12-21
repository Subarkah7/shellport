import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

export const MAX_LOG_BYTES = 1024 * 1024
let logFile: string | null = null

/** Aktifkan log ke `<userData>/logs/main.log` (rotasi 1 cadangan, maks. 1 MiB). */
export function initLog(userDataDir: string): string {
  const dir = join(userDataDir, 'logs')
  mkdirSync(dir, { recursive: true })
  logFile = join(dir, 'main.log')
  return logFile
}

/**
 * Sensor rahasia sebelum menulis log (PLAN › Risiko: redaksi logger).
 * Tidak pernah menjadi satu-satunya perlindungan — rahasia tetap tidak boleh di-log.
 */
export function redact(text: string): string {
  return (
    text
      // Blok private key PEM/OpenSSH utuh.
      .replace(
        /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
        '[REDACTED PRIVATE KEY]'
      )
      // key=value / key: value untuk field sensitif (JSON maupun teks).
      .replace(
        /("?(?:password|passphrase|passwd|secret|privateKey|private_key|token)"?\s*[:=]\s*)("(?:[^"\\]|\\.)*"|'[^']*'|[^\s,}]+)/gi,
        '$1[REDACTED]'
      )
      // Ciphertext vault (tidak rahasia, tapi tidak berguna di log).
      .replace(/\bv1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+/g, '[ENCRYPTED]')
  )
}

function format(level: string, context: string, detail: unknown): string {
  const body =
    detail instanceof Error
      ? `${detail.name}: ${detail.message}\n${detail.stack ?? ''}`
      : typeof detail === 'string'
        ? detail
        : JSON.stringify(detail)
  return `${new Date().toISOString()} ${level} [${context}] ${redact(body ?? '')}\n`
}

function write(line: string): void {
  if (!logFile) return
  try {
    const size = statSync(logFile, { throwIfNoEntry: false })?.size ?? 0
    if (size > MAX_LOG_BYTES) {
      renameSync(logFile, `${logFile}.1`)
    }
    appendFileSync(logFile, line)
  } catch {
    /* log tidak boleh membuat app crash */
  }
}

export function logError(context: string, err: unknown): void {
  const line = format('ERROR', context, err)
  process.stderr.write(line)
  write(line)
}

export function logInfo(context: string, message: string): void {
  write(format('INFO', context, message))
}
