/** Ubah error ssh2/jaringan menjadi pesan yang aman dan dapat dipahami. */
export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return 'Koneksi gagal'
  const e = err as Error & { level?: string; code?: string }
  if (e.level === 'client-authentication') return 'Autentikasi gagal'
  if (e.level === 'client-timeout') return 'Timeout saat menghubungkan'
  switch (e.code) {
    case 'ECONNREFUSED':
      return 'Koneksi ditolak (port tertutup atau server mati)'
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return 'Hostname tidak ditemukan'
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return 'Host tidak dapat dijangkau'
    case 'ETIMEDOUT':
      return 'Timeout saat menghubungkan'
    case 'ECONNRESET':
      return 'Koneksi diputus oleh server'
  }
  if (/host denied|verification failed/i.test(e.message)) return 'Host key ditolak'
  if (/privateKey|private key|passphrase/i.test(e.message)) {
    return 'Private key tidak bisa dibaca atau passphrase salah'
  }
  if (/agent/i.test(e.message)) return 'Gagal memakai SSH agent'
  return 'Koneksi gagal'
}
