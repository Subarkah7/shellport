import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateActivity, UpdateMode, UpdateState } from '../../src/shared/update'
import {
  CHECK_INTERVAL_MS,
  FIRST_CHECK_DELAY_MS,
  friendlyUpdateError,
  hasActivity,
  reduceUpdate,
  releaseUrl,
  resolveUpdateMode
} from '../../src/main/update/policy'
import { UpdateService, type UpdaterLike } from '../../src/main/update/update-service'

const base = { isPackaged: true, isAppImage: false, feedOverride: undefined }

describe('resolveUpdateMode', () => {
  it('Windows dan Linux AppImage: auto', () => {
    expect(resolveUpdateMode({ ...base, platform: 'win32' })).toBe('auto')
    expect(resolveUpdateMode({ ...base, platform: 'linux', isAppImage: true })).toBe('auto')
  })

  it('Linux deb/lainnya: manual', () => {
    expect(resolveUpdateMode({ ...base, platform: 'linux' })).toBe('manual')
  })

  it('macOS: manual sampai app di-sign', () => {
    expect(resolveUpdateMode({ ...base, platform: 'darwin' })).toBe('manual')
    expect(resolveUpdateMode({ ...base, platform: 'darwin', macAutoUpdate: true })).toBe('auto')
  })

  it('dev build tanpa feed: disabled; dengan feed: aktif', () => {
    expect(resolveUpdateMode({ ...base, platform: 'win32', isPackaged: false })).toBe('disabled')
    expect(
      resolveUpdateMode({
        ...base,
        platform: 'darwin',
        isPackaged: false,
        feedOverride: 'http://127.0.0.1:1/'
      })
    ).toBe('manual')
  })

  it('feed "off" mematikan update, termasuk di build terpasang', () => {
    expect(resolveUpdateMode({ ...base, platform: 'win32', feedOverride: 'off' })).toBe('disabled')
  })

  it('platform lain: disabled', () => {
    expect(resolveUpdateMode({ ...base, platform: 'freebsd' })).toBe('disabled')
  })
})

describe('helper', () => {
  it('releaseUrl', () => {
    expect(releaseUrl('1.2.3')).toBe('https://github.com/Subarkah7/shellport/releases/tag/v1.2.3')
    expect(releaseUrl(null)).toBe('https://github.com/Subarkah7/shellport/releases/latest')
  })

  it('hasActivity', () => {
    expect(hasActivity({ sessions: 0, transfers: 0, tunnels: 0 })).toBe(false)
    expect(hasActivity({ sessions: 0, transfers: 1, tunnels: 0 })).toBe(true)
  })

  it('friendlyUpdateError tidak membocorkan pesan mentah', () => {
    expect(friendlyUpdateError(new Error('getaddrinfo ENOTFOUND github.com'))).toMatch(/koneksi/)
    expect(friendlyUpdateError(new Error('HttpError: 404 Not Found'))).toMatch(/Belum ada rilis/)
    expect(friendlyUpdateError(new Error('sha512 checksum mismatch'))).toMatch(/rusak/)
    const raw = 'EACCES /Users/someone/Library/secret-path'
    expect(friendlyUpdateError(new Error(raw))).not.toContain('/Users')
  })
})

function state(mode: UpdateMode, patch: Partial<UpdateState> = {}): UpdateState {
  return {
    mode,
    currentVersion: '0.1.0',
    phase: 'idle',
    latestVersion: null,
    percent: null,
    lastCheckedAt: null,
    error: null,
    autoCheck: true,
    ...patch
  }
}

describe('reduceUpdate', () => {
  it('auto: available → downloading → progress → downloaded', () => {
    let s = reduceUpdate(state('auto'), { type: 'checking' }, 1)
    expect(s.phase).toBe('checking')
    s = reduceUpdate(s, { type: 'available', version: '0.2.0' }, 2)
    expect(s).toMatchObject({ phase: 'downloading', latestVersion: '0.2.0', percent: 0 })
    expect(s.lastCheckedAt).toBe(2)
    s = reduceUpdate(s, { type: 'progress', percent: 42.6 }, 3)
    expect(s.percent).toBe(43)
    s = reduceUpdate(s, { type: 'downloaded', version: '0.2.0' }, 4)
    expect(s).toMatchObject({ phase: 'downloaded', percent: 100 })
  })

  it('manual: berhenti di available', () => {
    const s = reduceUpdate(state('manual'), { type: 'available', version: '0.2.0' }, 2)
    expect(s).toMatchObject({ phase: 'available', latestVersion: '0.2.0', percent: null })
  })

  it('not-available → up-to-date dan mencatat waktu', () => {
    const s = reduceUpdate(state('auto'), { type: 'not-available' }, 9)
    expect(s).toMatchObject({ phase: 'up-to-date', lastCheckedAt: 9, latestVersion: null })
  })

  it('progress diabaikan di luar fase downloading', () => {
    const s0 = state('manual', { phase: 'available' })
    expect(reduceUpdate(s0, { type: 'progress', percent: 50 }, 1)).toBe(s0)
  })

  it('error tidak menghapus update yang sudah siap dipasang', () => {
    const ready = state('auto', { phase: 'downloaded', latestVersion: '0.2.0' })
    expect(reduceUpdate(ready, { type: 'error', message: 'x' }, 1)).toBe(ready)
    const s = reduceUpdate(state('auto', { phase: 'checking' }), { type: 'error', message: 'x' }, 5)
    expect(s).toMatchObject({ phase: 'error', error: 'x', lastCheckedAt: 5 })
  })
})

class FakeUpdater extends EventEmitter implements UpdaterLike {
  autoDownload = true
  autoInstallOnAppQuit = true
  checkForUpdates = vi.fn(async () => {
    this.emit('checking-for-update')
    return null
  })
  quitAndInstall = vi.fn()
}

function makeService(
  mode: UpdateMode,
  opts: { activity?: UpdateActivity; autoCheck?: boolean } = {}
): {
  svc: UpdateService
  updater: FakeUpdater
  changes: UpdateState[]
  saved: boolean[]
  errors: unknown[]
} {
  const updater = new FakeUpdater()
  const changes: UpdateState[] = []
  const saved: boolean[] = []
  const errors: unknown[] = []
  const svc = new UpdateService({
    updater,
    mode,
    currentVersion: '0.1.0',
    getAutoCheck: () => opts.autoCheck ?? true,
    saveAutoCheck: (v) => saved.push(v),
    getActivity: () => opts.activity ?? { sessions: 0, transfers: 0, tunnels: 0 },
    onChange: (s) => changes.push(s),
    logInfo: () => {},
    logError: (_m, e) => errors.push(e),
    now: () => 1000
  })
  return { svc, updater, changes, saved, errors }
}

describe('UpdateService', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('mode auto mengaktifkan autoDownload; manual tidak', () => {
    const a = makeService('auto')
    a.svc.start()
    expect(a.updater.autoDownload).toBe(true)
    expect(a.updater.autoInstallOnAppQuit).toBe(true)
    const m = makeService('manual')
    m.svc.start()
    expect(m.updater.autoDownload).toBe(false)
    expect(m.updater.autoInstallOnAppQuit).toBe(false)
  })

  it('tanpa updater = disabled dan check tidak melakukan apa pun', async () => {
    const svc = new UpdateService({
      updater: null,
      mode: 'auto',
      currentVersion: '0.1.0',
      getAutoCheck: () => true,
      saveAutoCheck: () => {},
      getActivity: () => ({ sessions: 0, transfers: 0, tunnels: 0 }),
      onChange: () => {},
      logInfo: () => {},
      logError: () => {}
    })
    svc.start()
    expect(svc.getState().mode).toBe('disabled')
    expect((await svc.check()).phase).toBe('idle')
  })

  it('jadwal: cek pertama setelah jeda, lalu berkala', async () => {
    const { svc, updater } = makeService('auto')
    svc.start()
    expect(updater.checkForUpdates).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS)
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1)
    updater.emit('update-not-available', { version: '0.1.0' })
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS)
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2)
    svc.stop()
  })

  it('autoCheck mati: tidak ada cek terjadwal, tapi cek manual tetap bisa', async () => {
    const { svc, updater } = makeService('auto', { autoCheck: false })
    svc.start()
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS * 2)
    expect(updater.checkForUpdates).not.toHaveBeenCalled()
    await svc.check()
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1)
  })

  it('setAutoCheck menyimpan pilihan dan menjadwal ulang', async () => {
    const { svc, updater, saved } = makeService('auto', { autoCheck: false })
    svc.start()
    expect(svc.setAutoCheck(true).autoCheck).toBe(true)
    expect(saved).toEqual([true])
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS)
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1)
    svc.setAutoCheck(false)
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS)
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1)
  })

  it('event updater diteruskan ke onChange; manual berhenti di available', async () => {
    const { svc, updater, changes } = makeService('manual')
    svc.start()
    await svc.check()
    updater.emit('update-available', { version: '0.2.0' })
    expect(changes.at(-1)).toMatchObject({ phase: 'available', latestVersion: '0.2.0' })
  })

  it('tidak menumpuk cek saat sedang mengunduh', async () => {
    const { svc, updater } = makeService('auto')
    svc.start()
    await svc.check()
    updater.emit('update-available', { version: '0.2.0' })
    await svc.check()
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1)
  })

  it('error checkForUpdates → pesan ramah, detail ke log', async () => {
    const { svc, updater, errors } = makeService('auto')
    svc.start()
    const boom = new Error('getaddrinfo ENOTFOUND github.com')
    updater.checkForUpdates.mockRejectedValueOnce(boom)
    const s = await svc.check()
    expect(s.phase).toBe('error')
    expect(s.error).toMatch(/koneksi internet/)
    expect(errors).toContain(boom)
  })

  it('install ditolak bila belum ada update yang terunduh', () => {
    const { svc } = makeService('auto')
    svc.start()
    expect(() => svc.install(true)).toThrow()
  })

  it('install di mode manual ditolak', async () => {
    const { svc, updater } = makeService('manual')
    svc.start()
    await svc.check()
    updater.emit('update-downloaded', { version: '0.2.0' })
    expect(() => svc.install(true)).toThrow()
  })

  async function downloaded(activity?: UpdateActivity): Promise<ReturnType<typeof makeService>> {
    const ctx = makeService('auto', { activity })
    ctx.svc.start()
    await ctx.svc.check()
    ctx.updater.emit('update-available', { version: '0.2.0' })
    ctx.updater.emit('update-downloaded', { version: '0.2.0' })
    return ctx
  }

  it('install tanpa aktivitas langsung restart', async () => {
    const { svc, updater } = await downloaded()
    expect(svc.install(false)).toEqual({ ok: true })
    await vi.advanceTimersByTimeAsync(200)
    expect(updater.quitAndInstall).toHaveBeenCalledWith(false, true)
  })

  it('install dengan sesi aktif minta konfirmasi; force tetap restart', async () => {
    const activity = { sessions: 2, transfers: 1, tunnels: 0 }
    const { svc, updater } = await downloaded(activity)
    expect(svc.install(false)).toEqual({ ok: false, blockers: activity })
    await vi.advanceTimersByTimeAsync(200)
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
    expect(svc.install(true)).toEqual({ ok: true })
    await vi.advanceTimersByTimeAsync(200)
    expect(updater.quitAndInstall).toHaveBeenCalledTimes(1)
  })
})
