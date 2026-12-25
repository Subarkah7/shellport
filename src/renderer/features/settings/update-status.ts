import type { UpdateState } from '@shared/update'

/** Teks status pembaruan untuk pengguna (Settings › Tentang dan dialog About). */
export function statusText(s: UpdateState): string {
  switch (s.phase) {
    case 'idle':
      return 'Belum diperiksa.'
    case 'checking':
      return 'Memeriksa pembaruan…'
    case 'up-to-date':
      return 'Kamu memakai versi terbaru.'
    case 'available':
      return `Versi ${s.latestVersion ?? ''} tersedia.`
    case 'downloading':
      return `Mengunduh versi ${s.latestVersion ?? ''}… ${s.percent ?? 0}%`
    case 'downloaded':
      return `Versi ${s.latestVersion ?? ''} siap dipasang. Restart untuk memperbarui.`
    case 'error':
      return s.error ?? 'Gagal memeriksa pembaruan.'
  }
}
