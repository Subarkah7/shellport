import { useEffect, useState, type FormEvent } from 'react'
import { Copy, Save } from 'lucide-react'
import type { Result } from '@shared/ipc'
import type { RecoveryKeyDraft } from '@shared/vault'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { useVaultStore } from '@renderer/stores/vault'

/** Sumber recovery key selain vault lokal (mis. recovery key akun yang sudah dibuat di main). */
export interface RecoveryKeySource {
  draft: RecoveryKeyDraft
  save: () => Promise<Result<string | null>>
  confirm: (group: string) => Promise<Result<null>>
}

/**
 * Menampilkan recovery key baru dan meminta konfirmasi (ketik ulang satu grup).
 * Key dibuat & dipasang di main; komponen ini hanya menampilkan draft-nya.
 * Tanpa `source` = recovery key vault lokal. Mount ulang komponen untuk memulai alur baru.
 */
export function RecoveryKeyPanel({
  onDone,
  onCancel,
  source,
  intro
}: {
  onDone: () => void
  onCancel?: () => void
  source?: RecoveryKeySource
  intro?: string
}): React.JSX.Element {
  const [draft, setDraft] = useState<RecoveryKeyDraft | null>(source?.draft ?? null)
  const [group, setGroup] = useState('')
  const [stored, setStored] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (source) return
    let alive = true
    window.api.vault.recovery.begin().then(
      (d) => alive && setDraft(d),
      () => alive && setError('Gagal membuat recovery key. Coba lagi.')
    )
    return () => {
      alive = false
    }
  }, [source])

  async function save(): Promise<void> {
    const res = await (source ? source.save() : window.api.vault.recovery.save())
    if (!res.ok) setError(res.error)
    else if (res.value) {
      setNote(`Tersimpan di ${res.value}`)
      setStored(true)
    }
  }

  async function copy(): Promise<void> {
    if (!draft) return
    await navigator.clipboard.writeText(draft.key)
    setNote('Disalin. Tempel ke password manager, lalu hapus dari clipboard.')
  }

  async function onSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await (source ? source.confirm(group) : window.api.vault.recovery.confirm(group))
      if (!res.ok) {
        setError(res.error)
        return
      }
      await useVaultStore.getState().refreshInfo()
      onDone()
    } catch {
      setError('Gagal menyimpan recovery key. Coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  if (!draft) {
    return <p className="text-sm text-muted-foreground">{error ?? 'Membuat recovery key…'}</p>
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        {intro ??
          'Recovery key adalah satu-satunya cara membuka vault jika master password terlupa. Simpan di tempat aman (password manager, atau cetak). Siapa pun yang memegangnya bisa membuka vault.'}
      </p>
      <div
        data-testid="recovery-key"
        className="grid grid-cols-4 gap-x-3 gap-y-1 rounded-md border bg-muted px-4 py-3 text-center font-mono text-base tracking-wider select-all"
      >
        {draft.key.split('-').map((g, i) => (
          <span key={i} title={`Grup ${i + 1}`}>
            {g}
          </span>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => void save()}>
          <Save />
          Simpan ke file…
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
          <Copy />
          Salin
        </Button>
      </div>
      {note && (
        <p className="text-xs text-muted-foreground" data-testid="recovery-note">
          {note}
        </p>
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor="recovery-confirm" data-group={draft.confirmGroup}>
          Ketik grup ke-{draft.confirmGroup} untuk konfirmasi
        </Label>
        <Input
          id="recovery-confirm"
          autoComplete="off"
          spellCheck={false}
          className="font-mono uppercase"
          maxLength={8}
          value={group}
          onChange={(e) => setGroup(e.target.value)}
        />
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={stored}
          onChange={(e) => setStored(e.target.checked)}
        />
        Saya sudah menyimpan recovery key ini di tempat aman.
      </label>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel}>
            Batal
          </Button>
        )}
        <Button type="submit" disabled={busy || !stored || !group.trim()}>
          {busy ? 'Menyimpan…' : 'Selesai'}
        </Button>
      </div>
    </form>
  )
}
