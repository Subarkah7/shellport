import { create } from 'zustand'
import type { FileEntry, SftpStatusKind, TransferInfo } from '@shared/sftp'

export type PanelSide = 'local' | 'remote'

export interface PanelState {
  cwd: string
  entries: FileEntry[]
  loading: boolean
  error: string | null
  showHidden: boolean
}

export interface SftpConn {
  sftpId: string
  hostId: string
  title: string
  status: SftpStatusKind
  message?: string
  /** Direktori home di server (untuk tombol Home). */
  remoteHome: string
  local: PanelState
  remote: PanelState
  transfers: Record<string, TransferInfo>
  /** Urutan transfer (terbaru di akhir). */
  order: string[]
}

const emptyPanel = (): PanelState => ({
  cwd: '',
  entries: [],
  loading: true,
  error: null,
  showHidden: false
})

interface SftpState {
  conns: Record<string, SftpConn>
  init: (sftpId: string, hostId: string, title: string) => void
  patch: (sftpId: string, patch: Partial<Omit<SftpConn, 'local' | 'remote'>>) => void
  patchPanel: (sftpId: string, side: PanelSide, patch: Partial<PanelState>) => void
  upsertTransfer: (info: TransferInfo) => void
  dropFinished: (sftpId: string) => void
  remove: (sftpId: string) => void
  clear: () => void
}

export const useSftpStore = create<SftpState>()((set) => {
  const update = (sftpId: string, fn: (c: SftpConn) => SftpConn): void =>
    set((st) => {
      const c = st.conns[sftpId]
      return c ? { conns: { ...st.conns, [sftpId]: fn(c) } } : {}
    })

  return {
    conns: {},
    init: (sftpId, hostId, title) =>
      set((st) => ({
        conns: {
          ...st.conns,
          [sftpId]: {
            sftpId,
            hostId,
            title,
            status: 'connecting',
            remoteHome: '',
            local: emptyPanel(),
            remote: emptyPanel(),
            transfers: {},
            order: []
          }
        }
      })),
    patch: (sftpId, patch) => update(sftpId, (c) => ({ ...c, ...patch })),
    patchPanel: (sftpId, side, patch) =>
      update(sftpId, (c) => ({ ...c, [side]: { ...c[side], ...patch } })),
    upsertTransfer: (info) =>
      update(info.sftpId, (c) => ({
        ...c,
        transfers: { ...c.transfers, [info.id]: info },
        order: c.transfers[info.id] ? c.order : [...c.order, info.id]
      })),
    dropFinished: (sftpId) =>
      update(sftpId, (c) => {
        const keep = c.order.filter((id) => {
          const s = c.transfers[id]?.status
          return s === 'queued' || s === 'running'
        })
        return {
          ...c,
          order: keep,
          transfers: Object.fromEntries(keep.map((id) => [id, c.transfers[id]!]))
        }
      }),
    remove: (sftpId) =>
      set((st) => {
        const conns = { ...st.conns }
        delete conns[sftpId]
        return { conns }
      }),
    clear: () => set({ conns: {} })
  }
})
