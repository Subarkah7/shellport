/**
 * Nama kanal IPC. File ini TIDAK boleh mengimpor paket npm apa pun karena
 * dipakai oleh preload yang berjalan di sandbox (hanya `electron` yang tersedia).
 */
export const IpcChannels = {
  appInfo: 'app:info'
} as const

export type IpcChannel = (typeof IpcChannels)[keyof typeof IpcChannels]
