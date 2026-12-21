import { useMemo, useState } from 'react'
import { Check, Copy, FileSpreadsheet, FileText, KeyRound, Lock, TriangleAlert } from 'lucide-react'
import {
  CSV_TEMPLATE,
  type ImportCandidate,
  type ImportPreview,
  type ImportSummary
} from '@shared/import'
import { Badge } from '@renderer/components/ui/badge'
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
import { cn } from '@renderer/lib/utils'

type Step =
  | { kind: 'source' }
  | { kind: 'preview'; preview: ImportPreview }
  | { kind: 'done'; summary: ImportSummary }

export function ImportHostsDialog({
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
      <DialogContent
        className="max-h-[85vh] overflow-hidden sm:max-w-3xl"
        data-testid="import-dialog"
      >
        <DialogHeader>
          <DialogTitle>Import host</DialogTitle>
          <DialogDescription>
            Dari <code className="rounded bg-muted px-1">~/.ssh/config</code> atau file CSV. Periksa
            dulu sebelum disimpan.
          </DialogDescription>
        </DialogHeader>
        <ImportFlow onClose={() => onOpenChange(false)} onImported={onImported} />
      </DialogContent>
    </Dialog>
  )
}

function ImportFlow({
  onClose,
  onImported
}: {
  onClose: () => void
  onImported: () => void
}): React.JSX.Element {
  const [step, setStep] = useState<Step>({ kind: 'source' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function load(
    run: () => Promise<{ ok: true; value: ImportPreview } | { ok: false; error: string }>
  ): Promise<void> {
    setBusy(true)
    setError(null)
    const res = await run()
    setBusy(false)
    if (!res.ok) return setError(res.error)
    if (res.value.candidates.length === 0) {
      return setError(
        res.value.warnings[0] ??
          (res.value.source === 'csv'
            ? 'Tidak ada baris yang bisa diimpor.'
            : 'Tidak ada host di file ini.')
      )
    }
    setStep({ kind: 'preview', preview: res.value })
  }

  async function pick(kind: 'ssh-config' | 'csv'): Promise<void> {
    const path = await window.api.import.pickFile(kind)
    if (!path) return
    await load(() =>
      kind === 'csv' ? window.api.import.previewCsv(path) : window.api.import.previewSshConfig(path)
    )
  }

  if (step.kind === 'source') {
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <SourceCard
            icon={<FileText className="size-5" />}
            title="SSH config"
            text="Host, user, port, IdentityFile, ProxyJump, dan LocalForward/RemoteForward/DynamicForward."
          >
            <Button
              size="sm"
              disabled={busy}
              onClick={() => void load(() => window.api.import.previewSshConfig())}
            >
              Baca ~/.ssh/config
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => void pick('ssh-config')}
            >
              File lain…
            </Button>
          </SourceCard>
          <SourceCard
            icon={<FileSpreadsheet className="size-5" />}
            title="CSV"
            text="Kolom: label, hostname, port, username, group, tags. Tanpa password/key."
          >
            <Button size="sm" disabled={busy} onClick={() => void pick('csv')}>
              Pilih file CSV…
            </Button>
            <CopyTemplateButton />
          </SourceCard>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Batal
          </Button>
        </DialogFooter>
      </div>
    )
  }

  if (step.kind === 'preview') {
    return (
      <PreviewStep
        preview={step.preview}
        onBack={() => setStep({ kind: 'source' })}
        onDone={(summary) => {
          onImported()
          setStep({ kind: 'done', summary })
        }}
      />
    )
  }

  const s = step.summary
  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="import-summary">
      <div className="flex items-center gap-2 text-sm font-medium">
        <Check className="size-5 text-emerald-500" />
        {s.hosts} host diimpor
      </div>
      <ul className="list-inside list-disc text-sm text-muted-foreground">
        {s.keysImported > 0 && (
          <li>{s.keysImported} SSH key baru disimpan terenkripsi di Keychain</li>
        )}
        {s.keysReused > 0 && <li>{s.keysReused} key sudah ada di Keychain dan dipakai ulang</li>}
        {s.forwards > 0 && <li>{s.forwards} preset port forwarding dibuat</li>}
        {s.groups > 0 && <li>{s.groups} grup baru dibuat</li>}
      </ul>
      {s.notes.length > 0 && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs break-all">
          <p className="mb-1 font-medium">Perlu perhatian:</p>
          <ul className="list-inside list-disc">
            {s.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      )}
      <DialogFooter>
        <Button onClick={onClose}>Selesai</Button>
      </DialogFooter>
    </div>
  )
}

function PreviewStep({
  preview,
  onBack,
  onDone
}: {
  preview: ImportPreview
  onBack: () => void
  onDone: (summary: ImportSummary) => void
}): React.JSX.Element {
  // Default: semua dipilih kecuali yang sudah ada.
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(preview.candidates.filter((c) => !c.duplicateOf).map((c) => c.id))
  )
  const [passphrases, setPassphrases] = useState<Record<string, string>>({})
  const [groupName, setGroupName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const byId = useMemo(() => new Map(preview.candidates.map((c) => [c.id, c])), [preview])

  const toggle = (id: string): void =>
    setSelected((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  async function submit(): Promise<void> {
    setBusy(true)
    setError(null)
    const res = await window.api.import.commit({
      token: preview.token,
      selected: [...selected],
      passphrases,
      groupName: groupName.trim() || null
    })
    setBusy(false)
    if (!res.ok) return setError(res.error)
    onDone(res.value)
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-3">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="min-w-0 truncate font-mono" title={preview.path}>
          {preview.path}
        </span>
        <span className="ml-auto shrink-0">
          {selected.size} dari {preview.candidates.length} dipilih
        </span>
        <Button
          size="sm"
          variant="ghost"
          className="h-6 text-xs"
          onClick={() => setSelected(new Set(preview.candidates.map((c) => c.id)))}
        >
          Semua
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-6 text-xs"
          onClick={() => setSelected(new Set())}
        >
          Tidak ada
        </Button>
      </div>

      {preview.warnings.length > 0 && (
        <details className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs break-all">
          <summary className="cursor-pointer font-medium">
            {preview.warnings.length} peringatan saat membaca file
          </summary>
          <ul className="mt-1 list-inside list-disc">
            {preview.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </details>
      )}

      <div
        className="max-h-[42vh] min-h-0 overflow-auto rounded-md border"
        data-testid="import-candidates"
      >
        {preview.candidates.map((c) => (
          <CandidateRow
            key={c.id}
            c={c}
            checked={selected.has(c.id)}
            onToggle={() => toggle(c.id)}
            jumpMissing={
              !!c.jumpCandidateId &&
              selected.has(c.id) &&
              !selected.has(c.jumpCandidateId) &&
              !byId.get(c.jumpCandidateId)?.duplicateOf
            }
            passphrase={passphrases[c.id] ?? ''}
            onPassphrase={(v) => setPassphrases((p) => ({ ...p, [c.id]: v }))}
          />
        ))}
      </div>

      {preview.source === 'ssh-config' && (
        <div className="flex items-center gap-2 text-sm">
          <label htmlFor="import-group" className="shrink-0 text-muted-foreground">
            Masukkan ke grup
          </label>
          <Input
            id="import-group"
            className="h-8 max-w-60"
            placeholder="(Ungrouped)"
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
          />
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button variant="outline" onClick={onBack}>
          Kembali
        </Button>
        <Button disabled={busy || selected.size === 0} onClick={() => void submit()}>
          {busy ? 'Mengimpor…' : `Import ${selected.size} host`}
        </Button>
      </DialogFooter>
    </div>
  )
}

function CandidateRow({
  c,
  checked,
  onToggle,
  jumpMissing,
  passphrase,
  onPassphrase
}: {
  c: ImportCandidate
  checked: boolean
  onToggle: () => void
  jumpMissing: boolean
  passphrase: string
  onPassphrase: (v: string) => void
}): React.JSX.Element {
  const keyName = c.key?.path.split(/[\\/]/).pop()
  const warnings = [
    ...c.warnings,
    ...(jumpMissing ? [`Jump host ${c.jumpLabel} tidak dipilih — jump tidak akan diatur`] : [])
  ]
  return (
    <div
      data-candidate={c.label}
      className={cn(
        'flex flex-col gap-1 border-b px-3 py-2 last:border-b-0',
        !checked && 'opacity-60'
      )}
    >
      <label className="flex cursor-pointer items-center gap-3">
        <input
          type="checkbox"
          checked={checked}
          onChange={onToggle}
          aria-label={`Pilih ${c.label}`}
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">{c.label}</span>
            {c.origin === 'jump' && (
              <Badge variant="secondary" className="text-[10px]">
                dari ProxyJump
              </Badge>
            )}
            {c.duplicateOf && (
              <Badge
                variant="secondary"
                className="text-[10px]"
                title={`Sama dengan host "${c.duplicateOf}"`}
              >
                sudah ada
              </Badge>
            )}
            {c.groupName && (
              <Badge variant="outline" className="text-[10px]">
                {c.groupName}
              </Badge>
            )}
          </span>
          <span className="block truncate font-mono text-xs text-muted-foreground">
            {c.username}@{c.hostname}
            {c.port !== 22 ? `:${c.port}` : ''}
            {c.jumpLabel ? ` · via ${c.jumpLabel}` : ''}
            {c.forwards.length > 0 ? ` · ${c.forwards.length} forward` : ''}
          </span>
        </span>
        <span className="flex max-w-48 shrink-0 items-center gap-1 truncate text-xs text-muted-foreground">
          {c.authType === 'key' ? (
            <>
              {c.key?.status === 'encrypted' ? (
                <Lock className="size-3" />
              ) : (
                <KeyRound className="size-3" />
              )}
              {c.key?.existingLabel ? `key: ${c.key.existingLabel}` : keyName}
            </>
          ) : c.authType === 'agent' ? (
            'SSH agent'
          ) : (
            'password saat connect'
          )}
        </span>
      </label>
      {checked && c.authType === 'key' && c.key?.status === 'encrypted' && !c.key.existingLabel && (
        <div className="ml-7 flex items-center gap-2">
          <Input
            type="password"
            aria-label={`Passphrase ${keyName}`}
            placeholder={`Passphrase ${keyName} (kosongkan untuk pakai agent/password)`}
            className="h-7 max-w-80 text-xs"
            value={passphrase}
            onChange={(e) => onPassphrase(e.target.value)}
          />
        </div>
      )}
      {warnings.length > 0 && (
        <ul className="ml-7 min-w-0 text-[11px] break-all text-amber-600 dark:text-amber-400">
          {warnings.map((w) => (
            <li key={w} className="flex items-start gap-1">
              <TriangleAlert className="mt-0.5 size-3 shrink-0" />
              {w}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function SourceCard({
  icon,
  title,
  text,
  children
}: {
  icon: React.ReactNode
  title: string
  text: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-4">
      <div className="flex items-center gap-2 font-medium">
        {icon}
        {title}
      </div>
      <p className="flex-1 text-xs text-muted-foreground">{text}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  )
}

function CopyTemplateButton(): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      size="sm"
      variant="ghost"
      onClick={() =>
        void navigator.clipboard.writeText(CSV_TEMPLATE).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        })
      }
    >
      {copied ? <Check /> : <Copy />}
      {copied ? 'Tersalin' : 'Salin template'}
    </Button>
  )
}
