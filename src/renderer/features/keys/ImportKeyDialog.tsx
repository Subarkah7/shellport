import { useRef, useState, type FormEvent } from 'react'
import { FileKey, ClipboardPaste } from 'lucide-react'
import type { ImportKeyInput } from '@shared/keys'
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
import { Textarea } from '@renderer/components/ui/textarea'
import { cn } from '@renderer/lib/utils'

type Mode = 'file' | 'paste'

export function ImportKeyDialog({
  open,
  onOpenChange,
  onImported
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onImported: () => void
}): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Import private key</DialogTitle>
          <DialogDescription>
            OpenSSH, PEM (PKCS#1/PKCS#8/SEC1), atau PuTTY. Key disimpan terenkripsi di vault.
          </DialogDescription>
        </DialogHeader>
        <ImportForm onClose={() => onOpenChange(false)} onImported={onImported} />
      </DialogContent>
    </Dialog>
  )
}

function ImportForm({
  onClose,
  onImported
}: {
  onClose: () => void
  onImported: () => void
}): React.JSX.Element {
  const [mode, setMode] = useState<Mode>('file')
  const [label, setLabel] = useState('')
  const [file, setFile] = useState<{ token: string; fileName: string; encrypted: boolean } | null>(
    null
  )
  const [text, setText] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [showPassphrase, setShowPassphrase] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const passphraseRef = useRef<HTMLInputElement>(null)

  async function pickFile(): Promise<void> {
    setError(null)
    const res = await window.api.keys.pickFile()
    if (!res.ok) {
      if (!res.canceled) setError(res.error)
      return
    }
    setFile({ token: res.token, fileName: res.fileName, encrypted: res.encrypted })
    setShowPassphrase(res.encrypted)
    if (!label) setLabel(res.fileName.replace(/\.(pem|key|ppk)$/i, ''))
  }

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    setError(null)
    if (!label.trim()) return setError('Label wajib diisi.')
    let source: ImportKeyInput['source']
    if (mode === 'file') {
      if (!file) return setError('Pilih file key dulu.')
      source = { kind: 'file', token: file.token }
    } else {
      if (!text.trim()) return setError('Paste isi private key.')
      source = { kind: 'text', text }
    }
    setBusy(true)
    const res = await window.api.keys.import({
      label,
      source,
      passphrase: passphrase || undefined
    })
    setBusy(false)
    if (res.ok) {
      onImported()
      onClose()
      return
    }
    setError(res.error)
    if (res.code === 'needs_passphrase' || res.code === 'bad_passphrase') {
      setShowPassphrase(true)
      requestAnimationFrame(() => passphraseRef.current?.select())
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1" role="tablist">
        {(
          [
            ['file', 'Dari file', FileKey],
            ['paste', 'Paste teks', ClipboardPaste]
          ] as const
        ).map(([m, text, Icon]) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => {
              setMode(m)
              setError(null)
            }}
            className={cn(
              'flex items-center justify-center gap-2 rounded-md px-3 py-1.5 text-sm text-muted-foreground',
              mode === m && 'bg-background font-medium text-foreground shadow-sm'
            )}
          >
            <Icon className="size-4" />
            {text}
          </button>
        ))}
      </div>

      {mode === 'file' ? (
        <div className="flex items-center gap-3">
          <Button type="button" variant="outline" onClick={() => void pickFile()}>
            Pilih file…
          </Button>
          <span
            className="min-w-0 truncate text-sm text-muted-foreground"
            data-testid="picked-file"
          >
            {file ? file.fileName : 'Belum ada file (default: ~/.ssh)'}
          </span>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <Label htmlFor="key-text">Private key</Label>
          <Textarea
            id="key-text"
            rows={7}
            spellCheck={false}
            autoComplete="off"
            className="font-mono text-xs"
            placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
      )}

      <div className="flex flex-col gap-2">
        <Label htmlFor="key-label">Label</Label>
        <Input
          id="key-label"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="laptop-kerja"
        />
      </div>

      {showPassphrase || mode === 'paste' ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor="key-passphrase">
            Passphrase {mode === 'paste' && !showPassphrase && '(jika ada)'}
          </Label>
          <Input
            id="key-passphrase"
            ref={passphraseRef}
            type="password"
            autoComplete="off"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Passphrase disimpan terenkripsi agar tidak perlu diketik saat connect.
          </p>
        </div>
      ) : null}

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
          {busy ? 'Mengimpor…' : 'Import'}
        </Button>
      </DialogFooter>
    </form>
  )
}
