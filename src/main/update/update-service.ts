import type {
  InstallUpdateResult,
  UpdateActivity,
  UpdateMode,
  UpdateState
} from '../../shared/update'
import {
  CHECK_INTERVAL_MS,
  FIRST_CHECK_DELAY_MS,
  friendlyUpdateError,
  hasActivity,
  reduceUpdate,
  type UpdaterEvent
} from './policy'

/** Bagian `electron-updater` yang dipakai (bisa diganti fake di test). */
export interface UpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  on(event: string, listener: (arg?: unknown) => void): unknown
  checkForUpdates(): Promise<unknown>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
}

export interface UpdateServiceDeps {
  updater: UpdaterLike | null
  mode: UpdateMode
  currentVersion: string
  getAutoCheck: () => boolean
  saveAutoCheck: (enabled: boolean) => void
  getActivity: () => UpdateActivity
  onChange: (state: UpdateState) => void
  logInfo: (message: string) => void
  logError: (message: string, err: unknown) => void
  now?: () => number
}

function versionOf(arg: unknown): string | null {
  if (typeof arg === 'object' && arg !== null && 'version' in arg) {
    const v = (arg as { version: unknown }).version
    if (typeof v === 'string') return v
  }
  return null
}

/** Mengatur siklus update: jadwal cek, state untuk UI, dan restart yang aman. */
export class UpdateService {
  private state: UpdateState
  private firstTimer: ReturnType<typeof setTimeout> | null = null
  private interval: ReturnType<typeof setInterval> | null = null
  private readonly now: () => number

  constructor(private readonly deps: UpdateServiceDeps) {
    this.now = deps.now ?? Date.now
    this.state = {
      mode: deps.updater ? deps.mode : 'disabled',
      currentVersion: deps.currentVersion,
      phase: 'idle',
      latestVersion: null,
      percent: null,
      lastCheckedAt: null,
      error: null,
      autoCheck: deps.getAutoCheck()
    }
  }

  getState(): UpdateState {
    return this.state
  }

  start(): void {
    const u = this.deps.updater
    if (!u || this.state.mode === 'disabled') return
    u.autoDownload = this.state.mode === 'auto'
    u.autoInstallOnAppQuit = this.state.mode === 'auto'

    u.on('checking-for-update', () => this.apply({ type: 'checking' }))
    u.on('update-not-available', () => this.apply({ type: 'not-available' }))
    u.on('update-available', (info) => {
      const version = versionOf(info)
      if (version) this.apply({ type: 'available', version })
    })
    u.on('download-progress', (p) => {
      const percent = (p as { percent?: unknown } | undefined)?.percent
      if (typeof percent === 'number') this.apply({ type: 'progress', percent })
    })
    u.on('update-downloaded', (info) => {
      const version = versionOf(info)
      if (version) this.apply({ type: 'downloaded', version })
    })
    u.on('error', (err) => {
      this.deps.logError('update', err)
      this.apply({ type: 'error', message: friendlyUpdateError(err) })
    })

    this.schedule()
  }

  stop(): void {
    if (this.firstTimer) clearTimeout(this.firstTimer)
    if (this.interval) clearInterval(this.interval)
    this.firstTimer = null
    this.interval = null
  }

  setAutoCheck(enabled: boolean): UpdateState {
    this.deps.saveAutoCheck(enabled)
    this.set({ ...this.state, autoCheck: enabled })
    this.stop()
    this.schedule()
    return this.state
  }

  /** Cek manual (tombol "Cek pembaruan") atau terjadwal. */
  async check(): Promise<UpdateState> {
    const u = this.deps.updater
    if (!u || this.state.mode === 'disabled') return this.state
    // Jangan menumpuk pengecekan atau mengganggu unduhan yang berjalan / siap dipasang.
    if (['checking', 'downloading', 'downloaded'].includes(this.state.phase)) return this.state
    try {
      await u.checkForUpdates()
    } catch (err) {
      this.deps.logError('update', err)
      this.apply({ type: 'error', message: friendlyUpdateError(err) })
    }
    return this.state
  }

  /** Restart & pasang. Tanpa `force`, ditolak bila masih ada sesi/transfer/tunnel. */
  install(force: boolean): InstallUpdateResult {
    const u = this.deps.updater
    if (!u || this.state.mode !== 'auto' || this.state.phase !== 'downloaded') {
      throw new Error('No downloaded update to install')
    }
    const activity = this.deps.getActivity()
    if (!force && hasActivity(activity)) return { ok: false, blockers: activity }
    this.deps.logInfo(`installing update ${this.state.latestVersion ?? '?'}`)
    // Beri waktu balasan IPC terkirim sebelum jendela ditutup.
    setTimeout(() => u.quitAndInstall(false, true), 100)
    return { ok: true }
  }

  private schedule(): void {
    if (!this.state.autoCheck || this.state.mode === 'disabled' || !this.deps.updater) return
    this.firstTimer = setTimeout(() => void this.check(), FIRST_CHECK_DELAY_MS)
    this.interval = setInterval(() => void this.check(), CHECK_INTERVAL_MS)
  }

  private apply(event: UpdaterEvent): void {
    const next = reduceUpdate(this.state, event, this.now())
    if (event.type === 'available' || event.type === 'downloaded') {
      this.deps.logInfo(`update ${event.type}: ${event.version}`)
    }
    this.set(next)
  }

  private set(next: UpdateState): void {
    if (next === this.state) return
    this.state = next
    this.deps.onChange(next)
  }
}
