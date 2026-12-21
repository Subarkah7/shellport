const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

/** 1536 → "1.5 KB" (basis 1024). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  let v = bytes
  let i = 0
  while (v >= 1024 && i < UNITS.length - 1) {
    v /= 1024
    i++
  }
  return `${i === 0 ? v : v < 10 ? v.toFixed(1) : Math.round(v)} ${UNITS[i]}`
}

export function formatSpeed(bytesPerSec: number): string {
  return bytesPerSec > 0 ? `${formatBytes(bytesPerSec)}/s` : ''
}

/** Sisa waktu "1m 05s" / "12s"; '' jika tidak bisa dihitung. */
export function formatEta(remainingBytes: number, bytesPerSec: number): string {
  if (bytesPerSec <= 0 || remainingBytes <= 0) return ''
  const s = Math.ceil(remainingBytes / bytesPerSec)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}j ${String(m % 60).padStart(2, '0')}m`
}

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
export function formatDate(ms: number): string {
  return ms > 0 ? dateFmt.format(ms) : ''
}

/** Folder induk dari sebuah path ("/a/b" → "/a", "C:\\x" → "C:\\"). */
export function parentPath(path: string, sep: string): string {
  const trimmed = path.length > 1 && path.endsWith(sep) ? path.slice(0, -1) : path
  const i = trimmed.lastIndexOf(sep)
  if (i <= 0) return sep === '/' ? '/' : trimmed.slice(0, i + 1) || trimmed
  // Windows: "C:\" tetap sebagai akar
  if (sep === '\\' && /^[A-Za-z]:$/.test(trimmed.slice(0, i))) return trimmed.slice(0, i + 1)
  return trimmed.slice(0, i)
}
