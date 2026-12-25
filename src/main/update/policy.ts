import type { UpdateActivity, UpdateMode, UpdateState } from '../../shared/update'

/**
 * Logika keputusan auto-update, murni (tanpa Electron/jaringan) agar bisa diuji.
 */

export const RELEASES_URL = 'https://github.com/Subarkah7/shellport/releases'
export const FIRST_CHECK_DELAY_MS = 10_000
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

/**
 * Squirrel.Mac menolak memasang update untuk app yang tidak di-sign. Ubah ke true setelah
 * build macOS memakai Developer ID + notarization (lihat docs/SYNC-PLAN.md › M9).
 */
export const MAC_AUTO_UPDATE = false

export interface ModeInput {
  platform: NodeJS.Platform
  isPackaged: boolean
  /** `process.env.APPIMAGE` terisi saat app berjalan dari AppImage. */
  isAppImage: boolean
  /** Nilai env `SHELLPORT_UPDATE_FEED` (URL feed generic untuk test, atau `off`). */
  feedOverride: string | undefined
  macAutoUpdate?: boolean
}

export function resolveUpdateMode(input: ModeInput): UpdateMode {
  if (input.feedOverride === 'off') return 'disabled'
  if (!input.isPackaged && !input.feedOverride) return 'disabled'
  switch (input.platform) {
    case 'win32':
      return 'auto'
    case 'darwin':
      return (input.macAutoUpdate ?? MAC_AUTO_UPDATE) ? 'auto' : 'manual'
    case 'linux':
      return input.isAppImage ? 'auto' : 'manual'
    default:
      return 'disabled'
  }
}

export function releaseUrl(version: string | null): string {
  return version ? `${RELEASES_URL}/tag/v${version}` : `${RELEASES_URL}/latest`
}

export function hasActivity(a: UpdateActivity): boolean {
  return a.sessions + a.transfers + a.tunnels > 0
}

/** Event dari updater, sudah dinormalisasi. */
export type UpdaterEvent =
  | { type: 'checking' }
  | { type: 'available'; version: string }
  | { type: 'not-available' }
  | { type: 'progress'; percent: number }
  | { type: 'downloaded'; version: string }
  | { type: 'error'; message: string }

/** Transisi state update. `now` = waktu event (ms). */
export function reduceUpdate(state: UpdateState, event: UpdaterEvent, now: number): UpdateState {
  switch (event.type) {
    case 'checking':
      return { ...state, phase: 'checking', error: null }
    case 'available':
      return {
        ...state,
        // Mode auto langsung mengunduh; manual berhenti di "tersedia".
        phase: state.mode === 'auto' ? 'downloading' : 'available',
        latestVersion: event.version,
        percent: state.mode === 'auto' ? 0 : null,
        lastCheckedAt: now,
        error: null
      }
    case 'not-available':
      return {
        ...state,
        phase: 'up-to-date',
        latestVersion: null,
        percent: null,
        lastCheckedAt: now,
        error: null
      }
    case 'progress':
      if (state.phase !== 'downloading') return state
      return { ...state, percent: Math.max(0, Math.min(100, Math.round(event.percent))) }
    case 'downloaded':
      return { ...state, phase: 'downloaded', latestVersion: event.version, percent: 100 }
    case 'error':
      // Gagal saat update sudah siap dipasang tidak boleh menghilangkan tombol restart.
      if (state.phase === 'downloaded') return state
      return { ...state, phase: 'error', percent: null, lastCheckedAt: now, error: event.message }
  }
}

/** Pesan error untuk UI; detail mentah hanya ke log. */
export function friendlyUpdateError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|net::ERR_/i.test(msg)) {
    return 'Tidak bisa menghubungi server pembaruan. Periksa koneksi internet.'
  }
  if (/\b(404|No published versions|Cannot find latest)/i.test(msg)) {
    return 'Belum ada rilis yang bisa dipasang untuk perangkat ini.'
  }
  if (/sha512|checksum/i.test(msg)) {
    return 'File pembaruan rusak saat diunduh. Coba lagi nanti.'
  }
  return 'Gagal memeriksa pembaruan. Coba lagi nanti.'
}
