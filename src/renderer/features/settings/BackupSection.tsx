import { useState, type FormEvent } from 'react'
import { Download, FileLock2, Upload } from 'lucide-react'
import { EXPORT_PASSWORD_MIN, type VaultImportPreview } from '@shared/vault-transfer'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { useForwardsStore } from '@renderer/stores/forwards'
import { useHostsStore } from '@renderer/stores/hosts'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSnippetsStore } from '@renderer/stores/snippets'

const ENTITY_LABEL: Record<keyof VaultImportPreview['counts'], string> = {
  hosts: 'Host',
  groups: 'Grup',
  keys: 'SSH key',
  knownHosts: 'Host key tepercaya',
  forwards: 'Port forwarding',
  snippets: 'Snippet'
}

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** Export/import vault terenkripsi — untuk backup atau pindah ke perangkat lain. */
export function BackupSection(): React.JSX.Element {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <ExportCard />
      <ImportCard />
    </div>
  )
}

function ExportCard(): React.JSX.Element {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [includeSettings, setIncludeSettings] = useState(true)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (password.length < EXPORT_PASSWORD_MIN) {
      return setMessage({
        ok: false,
        text: `Password export minimal ${EXPORT_PASSWORD_MIN} karakter.`
      })
    }
    if (password !== confirm)
      return setMessage({ ok: false, text: 'Konfirmasi password tidak sama.' })
    setBusy(true)
    setMessage(null)
    const res = await window.api.vault.exportToFile({ password, includeSettings })
    setBusy(false)
    if (!res.ok) {
      if (!res.canceled) setMessage({ ok: false, text: res.error })
      return
    }
    setPassword('')
    setConfirm('')
    setMessage({ ok: true, text: `Tersimpan: ${res.value.path}` })
  }

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-3 rounded-lg border p-4"
      data-testid="export-card"
    >
      <div className="flex items-center gap-2 font-medium">
        <Download className="size-4" />
        Export vault
      </div>
      <p className="text-xs text-muted-foreground">
        Semua host, password, SSH key, tunnel, dan snippet ke satu file terenkripsi. Simpan file dan
        password-nya di tempat terpisah.
      </p>
      <div className="flex flex-col gap-2">
        <Label htmlFor="export-password">Password export</Label>
        <Input
          id="export-password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Boleh sama dengan master password"
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="export-confirm">Ulangi password</Label>
        <Input
          id="export-confirm"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
      </div>
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <input
          type="checkbox"
          checked={includeSettings}
          onChange={(e) => setIncludeSettings(e.target.checked)}
        />
        Sertakan settings (tema, font, auto-lock)
      </label>
      {message && (
        <p
          role={message.ok ? 'status' : 'alert'}
          className={
            message.ok
              ? 'text-xs break-all text-emerald-600 dark:text-emerald-400'
              : 'text-xs text-destructive'
          }
          data-testid="export-message"
        >
          {message.text}
        </p>
      )}
      <Button type="submit" size="sm" disabled={busy} className="self-start">
        <FileLock2 />
        {busy ? 'Mengenkripsi…' : 'Export ke file…'}
      </Button>
    </form>
  )
}

function ImportCard(): React.JSX.Element {
  const [file, setFile] = useState<{ fileToken: string; fileName: string } | null>(null)
  const [password, setPassword] = useState('')
  const [preview, setPreview] = useState<VaultImportPreview | null>(null)
  const [applySettings, setApplySettings] = useState(false)
  const [done, setDone] = useState<VaultImportPreview['counts'] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  function reset(): void {
    setFile(null)
    setPassword('')
    setPreview(null)
    setApplySettings(false)
    setError(null)
  }

  async function pick(): Promise<void> {
    reset()
    setDone(null)
    const res = await window.api.vault.pickImportFile()
    if (res.ok) setFile(res.value)
    else if (!res.canceled) setError(res.error)
  }

  async function read(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (!file || !password) return
    setBusy(true)
    setError(null)
    const res = await window.api.vault.readImport(file.fileToken, password)
    setBusy(false)
    if (!res.ok) return setError(res.error)
    setPassword('')
    setPreview(res.value)
  }

  async function apply(): Promise<void> {
    if (!preview) return
    setBusy(true)
    const res = await window.api.vault.applyImport(preview.token, applySettings)
    setBusy(false)
    if (!res.ok) return setError(res.error)
    // Muat ulang semua data yang mungkin berubah.
    await Promise.all([
      useHostsStore.getState().load(),
      useSnippetsStore.getState().load(),
      useForwardsStore.getState().load(),
      useSettingsStore.getState().load()
    ])
    reset()
    setDone(res.value)
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border p-4" data-testid="import-card">
      <div className="flex items-center gap-2 font-medium">
        <Upload className="size-4" />
        Import vault
      </div>
      <p className="text-xs text-muted-foreground">
        Gabungkan isi file export ke perangkat ini. Data yang sudah ada diperbarui, tidak
        diduplikasi.
      </p>

      {!preview && (
        <>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => void pick()}>
              Pilih file…
            </Button>
            <span
              className="min-w-0 truncate text-xs text-muted-foreground"
              data-testid="import-file-name"
            >
              {file?.fileName ?? 'Belum ada file'}
            </span>
          </div>
          {file && (
            <form onSubmit={read} className="flex flex-col gap-2">
              <Label htmlFor="import-password">Password file</Label>
              <div className="flex gap-2">
                <Input
                  id="import-password"
                  type="password"
                  autoFocus
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <Button type="submit" size="sm" disabled={busy || !password}>
                  {busy ? 'Membuka…' : 'Buka'}
                </Button>
              </div>
            </form>
          )}
        </>
      )}

      {preview && (
        <div className="flex flex-col gap-2" data-testid="vault-import-preview">
          <p className="text-xs text-muted-foreground">
            {preview.fileName} · diekspor {dateFmt.format(preview.exportedAt)} · Shellport{' '}
            {preview.appVersion}
          </p>
          <table className="text-xs">
            <thead className="text-muted-foreground">
              <tr>
                <th className="text-left font-normal" />
                <th className="text-right font-normal">Baru</th>
                <th className="text-right font-normal">Diperbarui</th>
                <th className="text-right font-normal">Dilewati</th>
              </tr>
            </thead>
            <tbody>
              {(Object.keys(ENTITY_LABEL) as (keyof typeof ENTITY_LABEL)[]).map((k) => (
                <tr key={k} data-entity={k}>
                  <td>{ENTITY_LABEL[k]}</td>
                  <td className="text-right tabular-nums">{preview.counts[k].added}</td>
                  <td className="text-right tabular-nums">{preview.counts[k].updated}</td>
                  <td className="text-right tabular-nums">{preview.counts[k].skipped}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {preview.notes.length > 0 && (
            <ul className="list-inside list-disc rounded-md bg-amber-500/10 p-2 text-[11px] break-words">
              {preview.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          {preview.hasSettings && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={applySettings}
                onChange={(e) => setApplySettings(e.target.checked)}
              />
              Terapkan juga settings dari file (tema, font, auto-lock)
            </label>
          )}
          <div className="flex gap-2">
            <Button size="sm" disabled={busy} onClick={() => void apply()}>
              {busy ? 'Mengimpor…' : 'Import'}
            </Button>
            <Button size="sm" variant="ghost" onClick={reset}>
              Batal
            </Button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {done && (
        <p
          role="status"
          className="text-xs text-emerald-600 dark:text-emerald-400"
          data-testid="vault-import-done"
        >
          Import selesai: {done.hosts.added + done.hosts.updated} host,{' '}
          {done.keys.added + done.keys.updated} key, {done.snippets.added + done.snippets.updated}{' '}
          snippet, {done.forwards.added + done.forwards.updated} tunnel.
        </p>
      )}
    </div>
  )
}
