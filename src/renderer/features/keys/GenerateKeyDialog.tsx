import { useState, type FormEvent } from 'react'
import type { GenerateKeyInput } from '@shared/keys'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { cn } from '@renderer/lib/utils'

const TYPES: { value: GenerateKeyInput['type']; title: string; hint: string }[] = [
  { value: 'ed25519', title: 'Ed25519', hint: 'Direkomendasikan — cepat dan aman' },
  { value: 'rsa', title: 'RSA 4096', hint: 'Untuk server lama yang belum mendukung Ed25519' }
]

export function GenerateKeyDialog({
  open,
  onOpenChange,
  onGenerated
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onGenerated: (keyId: string) => void
}): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Generate SSH key</DialogTitle>
          <DialogDescription>
            Key baru langsung disimpan terenkripsi di vault. Salin public key-nya ke
            <code className="mx-1 rounded bg-muted px-1">~/.ssh/authorized_keys</code>di server.
          </DialogDescription>
        </DialogHeader>
        <GenerateForm onClose={() => onOpenChange(false)} onGenerated={onGenerated} />
      </DialogContent>
    </Dialog>
  )
}

function GenerateForm({
  onClose,
  onGenerated
}: {
  onClose: () => void
  onGenerated: (keyId: string) => void
}): React.JSX.Element {
  const [type, setType] = useState<GenerateKeyInput['type']>('ed25519')
  const [label, setLabel] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (!label.trim()) return setError('Label wajib diisi.')
    setBusy(true)
    setError(null)
    try {
      const key = await window.api.keys.generate({ label, type })
      onGenerated(key.id)
      onClose()
    } catch {
      setError('Gagal membuat key.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div role="radiogroup" aria-label="Tipe key" className="grid grid-cols-2 gap-2">
        {TYPES.map((t) => (
          <button
            key={t.value}
            type="button"
            role="radio"
            aria-checked={type === t.value}
            onClick={() => setType(t.value)}
            className={cn(
              'flex flex-col items-start gap-1 rounded-lg border p-3 text-left hover:bg-accent',
              type === t.value && 'border-ring ring-2 ring-ring/40'
            )}
          >
            <span className="text-sm font-medium">{t.title}</span>
            <span className="text-xs text-muted-foreground">{t.hint}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="gen-label">Label</Label>
        <Input
          id="gen-label"
          autoFocus
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="macbook-kerja"
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Batal
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? 'Membuat key…' : 'Generate'}
        </Button>
      </DialogFooter>
    </form>
  )
}
