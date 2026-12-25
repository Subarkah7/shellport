import { useState, type FormEvent } from 'react'
import { KeyRound, ShieldAlert, ShieldCheck } from 'lucide-react'
import { MASTER_PASSWORD_MIN } from '@shared/vault'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { useToasts } from '@renderer/lib/toast'
import { useVaultStore } from '@renderer/stores/vault'
import { RecoveryKeyDialog } from '@renderer/features/vault/RecoveryKeyDialog'

/** Status recovery key + ganti master password (Settings › Keamanan). */
export function SecuritySection(): React.JSX.Element {
  const info = useVaultStore((s) => s.info)
  const [recoveryOpen, setRecoveryOpen] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const has = info?.hasRecoveryKey ?? false
  const accountMode = info?.mode === 'account'

  return (
    <div className="flex flex-col gap-3">
      <div
        data-testid="recovery-status"
        className={
          has
            ? 'flex items-start gap-2 rounded-md border px-3 py-2 text-sm'
            : 'flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm'
        }
      >
        {has ? (
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-500" />
        ) : (
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />
        )}
        <span>
          {accountMode
            ? 'Vault ini tertaut ke akun sync: master password = password akun, dan recovery key akun dipakai untuk memulihkannya (atur di Akun & sync).'
            : has
              ? `Recovery key aktif${
                  info?.recoveryCreatedAt
                    ? ` (dibuat ${new Date(info.recoveryCreatedAt).toLocaleDateString()})`
                    : ''
                }. Membuat yang baru membuat recovery key lama tidak berlaku.`
              : 'Belum ada recovery key. Jika master password terlupa, data vault tidak bisa dipulihkan.'}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        {!accountMode && (
          <Button variant="outline" size="sm" onClick={() => setRecoveryOpen(true)}>
            <ShieldCheck />
            {has ? 'Buat recovery key baru' : 'Buat recovery key'}
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={() => setPasswordOpen(true)}>
          <KeyRound />
          Ganti master password
        </Button>
      </div>
      <RecoveryKeyDialog open={recoveryOpen} onOpenChange={setRecoveryOpen} />
      <Dialog open={passwordOpen} onOpenChange={setPasswordOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Ganti master password</DialogTitle>
            <DialogDescription>
              {accountMode
                ? 'Mengganti password akun (butuh koneksi). Perangkat lain perlu masuk lagi dengan password baru.'
                : 'Data vault tidak dienkripsi ulang; recovery key tetap berlaku.'}
            </DialogDescription>
          </DialogHeader>
          <ChangePasswordForm accountMode={accountMode} onDone={() => setPasswordOpen(false)} />
        </DialogContent>
      </Dialog>
    </div>
  )
}

function ChangePasswordForm({
  onDone,
  accountMode
}: {
  onDone: () => void
  accountMode: boolean
}): React.JSX.Element {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (next.length < MASTER_PASSWORD_MIN) {
      setError(`Master password baru minimal ${MASTER_PASSWORD_MIN} karakter.`)
      return
    }
    if (next !== confirm) {
      setError('Konfirmasi password tidak sama.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await (accountMode
        ? window.api.account.changePassword({ current, next })
        : window.api.vault.changePassword({ current, next }))
      if (!res.ok) {
        setError(res.error)
        return
      }
      useToasts.getState().push('Master password diganti.', 'info')
      onDone()
    } catch {
      setError('Gagal mengganti master password. Coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label htmlFor="pw-current">Master password saat ini</Label>
        <Input
          id="pw-current"
          type="password"
          autoFocus
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="pw-next">Master password baru</Label>
        <Input
          id="pw-next"
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="pw-confirm">Ulangi master password baru</Label>
        <Input
          id="pw-confirm"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>
          Batal
        </Button>
        <Button type="submit" disabled={busy || !current}>
          {busy ? 'Menyimpan…' : 'Ganti password'}
        </Button>
      </div>
    </form>
  )
}
