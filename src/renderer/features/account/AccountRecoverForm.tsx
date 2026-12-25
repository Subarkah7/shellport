import { useState, type FormEvent } from 'react'
import { MASTER_PASSWORD_MIN } from '@shared/vault'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { useAccountStore } from '@renderer/stores/account'
import { useVaultStore } from '@renderer/stores/vault'

/** Lupa password akun: recovery key akun → password baru (butuh koneksi ke server). */
export function AccountRecoverForm({
  serverUrl,
  email: initialEmail,
  askEmail,
  onDone,
  onBack
}: {
  serverUrl?: string
  email?: string
  askEmail?: boolean
  onDone?: () => void
  onBack: () => void
}): React.JSX.Element {
  const [email, setEmail] = useState(initialEmail ?? '')
  const [recoveryKey, setRecoveryKey] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (password.length < MASTER_PASSWORD_MIN) {
      return setError(`Password baru minimal ${MASTER_PASSWORD_MIN} karakter.`)
    }
    if (password !== confirm) return setError('Konfirmasi password tidak sama.')
    setBusy(true)
    setError(null)
    try {
      const res = await window.api.account.recover({
        ...(serverUrl ? { serverUrl } : {}),
        ...(askEmail && email ? { email } : {}),
        recoveryKey,
        newPassword: password
      })
      if (!res.ok) return setError(res.error)
      await Promise.all([useAccountStore.getState().load(), useVaultStore.getState().refreshInfo()])
      onDone?.()
    } catch {
      setError('Gagal memulihkan akun. Coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      {askEmail && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="rec-email">Email akun</Label>
          <Input
            id="rec-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor="rec-key">Recovery key akun</Label>
        <Input
          id="rec-key"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
          className="font-mono text-xs uppercase"
          value={recoveryKey}
          onChange={(e) => setRecoveryKey(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="rec-pw">Password akun baru</Label>
        <Input
          id="rec-pw"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="rec-pw2">Ulangi password akun baru</Label>
        <Input
          id="rec-pw2"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        Password baru berlaku di semua perangkat; perangkat lain perlu masuk lagi.
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" disabled={busy || !recoveryKey.trim()}>
        {busy ? 'Memulihkan…' : 'Pulihkan akun'}
      </Button>
      <button type="button" className="text-xs text-muted-foreground underline" onClick={onBack}>
        Kembali
      </button>
    </form>
  )
}
