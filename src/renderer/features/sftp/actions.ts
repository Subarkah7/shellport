import type { HostSummary } from '@shared/hosts'
import type { FsResult } from '@shared/sftp'
import { parentPath } from '@renderer/lib/format'
import { useSessionsStore } from '@renderer/stores/sessions'
import { useSftpStore, type PanelSide } from '@renderer/stores/sftp'
import { withPassword } from '@renderer/features/terminal/connect'

const unsubscribers = new Map<string, () => void>()
const refreshTimers = new Map<string, ReturnType<typeof setTimeout>>()
export const isWindows = navigator.platform.toLowerCase().startsWith('win')
export const sepOf = (side: PanelSide): string => (side === 'remote' ? '/' : isWindows ? '\\' : '/')
const other = (side: PanelSide): PanelSide => (side === 'local' ? 'remote' : 'local')

function conn(
  sftpId: string
): ReturnType<typeof useSftpStore.getState>['conns'][string] | undefined {
  return useSftpStore.getState().conns[sftpId]
}

/** Buka tab SFTP untuk host (meminta password bila tidak tersimpan). */
export function openSftp(host: HostSummary): void {
  withPassword(host, (password) => void start(host, password))
}

async function start(host: HostSummary, password?: string): Promise<void> {
  const sftpId = crypto.randomUUID()
  const store = useSftpStore.getState()
  store.init(sftpId, host.id, host.label)
  const offStatus = window.api.sftp.onStatus(sftpId, (s) => {
    useSftpStore.getState().patch(sftpId, { status: s.status, message: s.message })
  })
  const offTransfer = window.api.sftp.onTransfer(sftpId, (info) => {
    useSftpStore.getState().upsertTransfer(info)
    if (info.status === 'done') {
      // Segarkan panel tujuan jika sedang menampilkan folder tujuan.
      const side: PanelSide = info.direction === 'upload' ? 'remote' : 'local'
      const destDir = parentPath(
        info.direction === 'upload' ? info.remotePath : info.localPath,
        sepOf(side)
      )
      const c = conn(sftpId)
      if (c && (destDir === c[side].cwd || destDir.startsWith(c[side].cwd)))
        scheduleRefresh(sftpId, side)
    }
  })
  unsubscribers.set(sftpId, () => {
    offStatus()
    offTransfer()
  })
  useSessionsStore
    .getState()
    .addSftpTab({ sftpId, hostId: host.id, title: host.label, color: host.color })

  void navigate(sftpId, 'local', await window.api.local.home())
  const res = await window.api.sftp.open(sftpId, host.id, password)
  if (res.ok) {
    store.patch(sftpId, { remoteHome: res.value })
    void navigate(sftpId, 'remote', res.value)
  } else store.patchPanel(sftpId, 'remote', { loading: false, error: res.error })
}

export async function navigate(sftpId: string, side: PanelSide, path: string): Promise<void> {
  const store = useSftpStore.getState()
  store.patchPanel(sftpId, side, { loading: true, error: null })
  const res =
    side === 'local' ? await window.api.local.list(path) : await window.api.sftp.list(sftpId, path)
  if (!conn(sftpId)) return
  if (res.ok) store.patchPanel(sftpId, side, { cwd: path, entries: res.value, loading: false })
  else store.patchPanel(sftpId, side, { loading: false, error: res.error })
}

export function refresh(sftpId: string, side: PanelSide): Promise<void> {
  const c = conn(sftpId)
  return c ? navigate(sftpId, side, c[side].cwd) : Promise.resolve()
}

function scheduleRefresh(sftpId: string, side: PanelSide): void {
  const key = `${sftpId}:${side}`
  clearTimeout(refreshTimers.get(key))
  refreshTimers.set(
    key,
    setTimeout(() => {
      refreshTimers.delete(key)
      void refresh(sftpId, side)
    }, 300)
  )
}

async function afterOp<T>(
  sftpId: string,
  side: PanelSide,
  res: FsResult<T>
): Promise<string | null> {
  if (!res.ok) return res.error
  await refresh(sftpId, side)
  return null
}

/** @returns pesan error atau null. */
export async function mkdir(sftpId: string, side: PanelSide, name: string): Promise<string | null> {
  const cwd = conn(sftpId)?.[side].cwd ?? ''
  const res =
    side === 'local'
      ? await window.api.local.mkdir(cwd, name)
      : await window.api.sftp.mkdir(sftpId, cwd, name)
  return afterOp(sftpId, side, res)
}

export async function rename(
  sftpId: string,
  side: PanelSide,
  path: string,
  newName: string
): Promise<string | null> {
  const res =
    side === 'local'
      ? await window.api.local.rename(path, newName)
      : await window.api.sftp.rename(sftpId, path, newName)
  return afterOp(sftpId, side, res)
}

export async function remove(
  sftpId: string,
  side: PanelSide,
  paths: string[]
): Promise<string | null> {
  const res =
    side === 'local'
      ? await window.api.local.trash(paths)
      : await window.api.sftp.delete(sftpId, paths)
  return afterOp(sftpId, side, res)
}

/** Salin `paths` dari panel `from` ke folder aktif panel seberang. */
export async function transfer(
  sftpId: string,
  from: PanelSide,
  paths: string[]
): Promise<string | null> {
  const c = conn(sftpId)
  if (!c || paths.length === 0) return null
  const destDir = c[other(from)].cwd
  const res =
    from === 'local'
      ? await window.api.sftp.upload(sftpId, paths, destDir)
      : await window.api.sftp.download(sftpId, paths, destDir)
  return res.ok ? null : res.error
}

/** Nama yang sudah ada di folder tujuan (untuk konfirmasi timpa). */
export function conflicts(
  sftpId: string,
  to: PanelSide,
  paths: string[],
  fromSide: PanelSide
): string[] {
  const c = conn(sftpId)
  if (!c) return []
  const existing = new Set(c[to].entries.map((e) => e.name))
  const sep = sepOf(fromSide)
  return paths.map((p) => p.slice(p.lastIndexOf(sep) + 1)).filter((n) => existing.has(n))
}

export function cancelTransfer(transferId: string): void {
  void window.api.sftp.cancel(transferId)
}

export function clearFinished(sftpId: string): void {
  void window.api.sftp.clearFinished(sftpId)
  useSftpStore.getState().dropFinished(sftpId)
}

/** Tutup tab apa pun (terminal: semua pane; SFTP: koneksi + antrean). */
export function closeWorkspaceTab(tabId: string): void {
  const sessions = useSessionsStore.getState()
  const tab = sessions.tabs.find((t) => t.id === tabId)
  if (!tab) return
  if (tab.kind === 'terminal') return sessions.closeTab(tabId)
  void window.api.sftp.close(tab.sftpId).catch(() => {})
  unsubscribers.get(tab.sftpId)?.()
  unsubscribers.delete(tab.sftpId)
  useSftpStore.getState().remove(tab.sftpId)
  sessions.removeTab(tabId)
}

/** Vault terkunci: main sudah menutup koneksi; bersihkan sisi renderer. */
export function closeAllSftpLocal(): void {
  for (const off of unsubscribers.values()) off()
  unsubscribers.clear()
  useSftpStore.getState().clear()
}
