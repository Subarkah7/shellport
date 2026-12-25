import type { SyncState } from '@shared/account'

export const SYNC_LABEL: Record<SyncState, string> = {
  disabled: 'Sync tidak aktif',
  idle: 'Tersinkron',
  syncing: 'Menyinkron…',
  offline: 'Offline',
  error: 'Sync gagal',
  upgrade: 'Butuh paket berbayar',
  reauth: 'Perlu masuk lagi',
  revoked: 'Akses dicabut'
}

export function timeAgo(ts: number | null): string {
  if (!ts) return 'belum pernah'
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (s < 10) return 'baru saja'
  if (s < 60) return `${s} detik lalu`
  if (s < 3600) return `${Math.round(s / 60)} menit lalu`
  return new Date(ts).toLocaleString()
}
