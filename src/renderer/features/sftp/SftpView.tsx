import { RotateCw } from 'lucide-react'
import { useSftpStore } from '@renderer/stores/sftp'
import { FilePanel } from './FilePanel'
import { TransferQueue } from './TransferQueue'

export function SftpView({ sftpId }: { sftpId: string }): React.JSX.Element | null {
  const conn = useSftpStore((s) => s.conns[sftpId])
  if (!conn) return null
  return (
    <div
      className="flex h-full min-h-0 flex-col"
      data-sftp-id={sftpId}
      data-sftp-status={conn.status}
    >
      {conn.status === 'connecting' && (
        <div className="flex items-center gap-2 bg-amber-500/15 px-3 py-1 text-xs text-amber-600 dark:text-amber-200">
          <RotateCw className="size-3.5 animate-spin" />
          Membuka SFTP ke {conn.title}…
        </div>
      )}
      {(conn.status === 'error' || conn.status === 'disconnected') && (
        <div
          role="status"
          className="bg-red-500/15 px-3 py-1 text-xs text-red-600 dark:text-red-200"
        >
          {conn.status === 'error' ? 'Gagal' : 'Terputus'}: {conn.message} — tutup tab dan buka
          ulang SFTP.
        </div>
      )}
      <div className="flex min-h-0 flex-1 divide-x">
        <FilePanel sftpId={sftpId} side="local" />
        <FilePanel sftpId={sftpId} side="remote" />
      </div>
      <TransferQueue sftpId={sftpId} />
    </div>
  )
}
