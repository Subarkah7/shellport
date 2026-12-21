export const DEFAULT_AUTO_LOCK_MINUTES = 15
const CHECK_INTERVAL_MS = 15_000

export interface AutoLockOptions {
  /** Detik sejak input terakhir pengguna (Electron: powerMonitor.getSystemIdleTime). */
  getIdleSeconds: () => number
  /** Batas idle dalam menit; 0 = auto-lock idle dimatikan. */
  getTimeoutMinutes: () => number
  isUnlocked: () => boolean
  lock: () => void
}

/** Memeriksa idle secara berkala dan mengunci vault bila batas terlewati. */
export class AutoLock {
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(private readonly opts: AutoLockOptions) {}

  start(): void {
    this.stop()
    this.timer = setInterval(() => this.check(), CHECK_INTERVAL_MS)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** @returns true jika vault dikunci pada pemeriksaan ini. */
  check(): boolean {
    const minutes = this.opts.getTimeoutMinutes()
    if (minutes <= 0 || !this.opts.isUnlocked()) return false
    if (this.opts.getIdleSeconds() >= minutes * 60) {
      this.opts.lock()
      return true
    }
    return false
  }
}
