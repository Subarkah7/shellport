import { z } from 'zod'

/**
 * Auto-update (M9, docs/SYNC-PLAN.md).
 * - `auto`: unduh di latar belakang, pasang saat restart (Windows, Linux AppImage).
 * - `manual`: hanya beri tahu + link ke halaman release (macOS tanpa code signing, Linux deb).
 * - `disabled`: dev build tanpa feed override, atau feed dimatikan untuk test.
 */
export type UpdateMode = 'auto' | 'manual' | 'disabled'

export type UpdatePhase =
  'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'downloaded' | 'error'

export interface UpdateState {
  mode: UpdateMode
  currentVersion: string
  phase: UpdatePhase
  /** Versi terbaru yang ditemukan (phase available/downloading/downloaded). */
  latestVersion: string | null
  /** 0–100 saat phase `downloading`. */
  percent: number | null
  lastCheckedAt: number | null
  /** Pesan yang aman ditampilkan ke pengguna (phase `error`). */
  error: string | null
  /** Cek otomatis saat start dan berkala. */
  autoCheck: boolean
}

/** Aktivitas yang akan terputus bila app di-restart untuk update. */
export interface UpdateActivity {
  sessions: number
  transfers: number
  tunnels: number
}

export type InstallUpdateResult = { ok: true } | { ok: false; blockers: UpdateActivity }

export const InstallUpdateSchema = z.object({ force: z.boolean() })
export const SetAutoCheckSchema = z.object({ enabled: z.boolean() })
