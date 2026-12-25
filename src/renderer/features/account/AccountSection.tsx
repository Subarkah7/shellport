import { useEffect, useState, type FormEvent } from 'react'
import { History, LogOut, MonitorX, RefreshCw, ShieldCheck } from 'lucide-react'
import type { AccountSummary, ConflictSummary, DeviceSummary, Entitlements } from '@shared/account'
import type { RecoveryKeyDraft } from '@shared/vault'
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
import { useAccountStore } from '@renderer/stores/account'
import { useVaultStore } from '@renderer/stores/vault'
import { RecoveryKeyPanel } from '@renderer/features/vault/RecoveryKeyPanel'
import { AccountLoginForm } from './AccountLoginForm'
import { AccountRecoverForm } from './AccountRecoverForm'
import { SYNC_LABEL, timeAgo } from './syncLabels'

const ACCOUNT_RECOVERY_INTRO =
  'Ini recovery key AKUN: satu-satunya cara memulihkan akun & data sync jika password akun terlupa. Simpan di tempat aman. Recovery key vault lama (jika ada) diganti dengan yang ini.'

/** Settings › Akun & sync. */
export function AccountSection(): React.JSX.Element {
  const summary = useAccountStore((s) => s.summary)
  useEffect(() => void useAccountStore.getState().load(), [])
  if (!summary) return <p className="text-sm text-muted-foreground">…</p>
  return summary.linked ? <LinkedAccount summary={summary} /> : <LinkAccount summary={summary} />
}

// ── belum tertaut ────────────────────────────────────────────────────────────

function LinkAccount({ summary }: { summary: AccountSummary }): React.JSX.Element {
  const [tab, setTab] = useState<'register' | 'login'>('register')
  const [step, setStep] = useState<'form' | 'recovery' | 'verify' | 'forgot'>('form')
  const [draft, setDraft] = useState<RecoveryKeyDraft | null>(null)
  const [reg, setReg] = useState({
    serverUrl: summary.serverUrl,
    email: '',
    password: '',
    confirm: ''
  })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [forgot, setForgot] = useState({ serverUrl: summary.serverUrl, email: '' })

  async function register(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (reg.password.length < 8) return setError('Password akun minimal 8 karakter.')
    if (reg.password !== reg.confirm) return setError('Konfirmasi password tidak sama.')
    setBusy(true)
    setError(null)
    try {
      const res = await window.api.account.register({
        serverUrl: reg.serverUrl,
        email: reg.email,
        password: reg.password
      })
      if (!res.ok) return setError(res.error)
      setDraft(res.value)
      setReg((r) => ({ ...r, password: '', confirm: '' }))
      setStep('recovery')
    } catch {
      setError('Gagal mendaftar. Coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  const note = (
    <p className="rounded-md bg-accent px-3 py-2 text-xs text-muted-foreground">
      Sync menyimpan data terenkripsi end-to-end di server: server tidak bisa membaca host,
      password, atau SSH key kamu. Setelah ditautkan,{' '}
      <b>master password di perangkat ini = password akun</b>, dan semua data vault ini ikut
      diunggah.
    </p>
  )

  if (step === 'recovery' && draft) {
    return (
      <RecoveryKeyPanel
        intro={ACCOUNT_RECOVERY_INTRO}
        source={{
          draft,
          save: () => window.api.account.saveRecovery(),
          confirm: (g) => window.api.account.confirmRecovery(g)
        }}
        onDone={() => setStep('verify')}
      />
    )
  }
  if (step === 'verify') {
    return (
      <div className="flex flex-col gap-3" data-testid="verify-step">
        <p className="text-sm">
          Kami mengirim link verifikasi ke <b>{reg.email}</b>. Klik link itu, lalu masuk di bawah
          untuk menautkan vault ini ke akun.
        </p>
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={async () => {
            const r = await window.api.account.resendVerification()
            useToasts
              .getState()
              .push(r.ok ? 'Email verifikasi dikirim ulang.' : r.error, r.ok ? 'info' : 'error')
          }}
        >
          Kirim ulang email
        </Button>
        <AccountLoginForm
          defaultServerUrl={reg.serverUrl}
          fixedEmail={reg.email}
          submitLabel="Masuk & tautkan"
        />
      </div>
    )
  }
  if (step === 'forgot') {
    return (
      <AccountRecoverForm
        serverUrl={forgot.serverUrl}
        email={forgot.email}
        askEmail
        onBack={() => setStep('form')}
      />
    )
  }

  return (
    <div className="flex flex-col gap-3">
      {note}
      <div className="flex gap-1 rounded-md bg-muted p-1 text-sm" role="tablist">
        {(['register', 'login'] as const).map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`flex-1 rounded px-3 py-1 ${tab === t ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground'}`}
          >
            {t === 'register' ? 'Buat akun' : 'Sudah punya akun'}
          </button>
        ))}
      </div>
      {tab === 'login' ? (
        <AccountLoginForm
          defaultServerUrl={summary.serverUrl}
          submitLabel="Masuk & tautkan"
          onForgot={(serverUrl, email) => {
            setForgot({ serverUrl, email })
            setStep('forgot')
          }}
        />
      ) : (
        <form onSubmit={register} className="flex flex-col gap-3">
          <div className="flex flex-col gap-2">
            <Label htmlFor="reg-server">Server sync</Label>
            <Input
              id="reg-server"
              placeholder="https://sync.example.com"
              value={reg.serverUrl}
              onChange={(e) => setReg({ ...reg, serverUrl: e.target.value })}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="reg-email">Email</Label>
            <Input
              id="reg-email"
              type="email"
              autoComplete="username"
              value={reg.email}
              onChange={(e) => setReg({ ...reg, email: e.target.value })}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="reg-pw">Password akun</Label>
            <Input
              id="reg-pw"
              type="password"
              autoComplete="new-password"
              value={reg.password}
              onChange={(e) => setReg({ ...reg, password: e.target.value })}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="reg-pw2">Ulangi password akun</Label>
            <Input
              id="reg-pw2"
              type="password"
              autoComplete="new-password"
              value={reg.confirm}
              onChange={(e) => setReg({ ...reg, confirm: e.target.value })}
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" disabled={busy || !reg.serverUrl || !reg.email}>
            {busy ? 'Mendaftar…' : 'Buat akun'}
          </Button>
        </form>
      )}
    </div>
  )
}

// ── tertaut ──────────────────────────────────────────────────────────────────

function LinkedAccount({ summary }: { summary: AccountSummary }): React.JSX.Element {
  const { status } = summary
  const [ent, setEnt] = useState<Entitlements | null>(null)
  const [devices, setDevices] = useState<DeviceSummary[] | null>(null)
  const [conflicts, setConflicts] = useState<ConflictSummary[]>([])
  const [logoutOpen, setLogoutOpen] = useState(false)
  const [rotateOpen, setRotateOpen] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const online = !['reauth', 'revoked'].includes(status.state)

  useEffect(() => {
    let alive = true
    void window.api.account.conflicts().then((c) => alive && setConflicts(c))
    if (online) {
      void window.api.account.entitlements().then((r) => alive && r.ok && setEnt(r.value))
      void window.api.account.devices().then((r) => alive && r.ok && setDevices(r.value))
    }
    return () => {
      alive = false
    }
  }, [online, reloadKey, status.lastSyncAt])

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 rounded-md border px-3 py-3 text-sm">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1">
            <b>{summary.email}</b>{' '}
            <span className="text-muted-foreground">· {summary.serverUrl}</span>
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void window.api.account.syncNow()}
            data-testid="sync-now"
          >
            <RefreshCw className={status.state === 'syncing' ? 'animate-spin' : undefined} />
            Sync sekarang
          </Button>
        </div>
        <div className="text-xs text-muted-foreground">
          <span data-testid="sync-state" data-state={status.state}>
            {SYNC_LABEL[status.state]}
          </span>{' '}
          · terakhir {timeAgo(status.lastSyncAt)}
          {status.pending > 0 && ` · ${status.pending} perubahan menunggu`}
        </div>
        {status.message && (
          <p className="text-xs text-amber-600 dark:text-amber-400">{status.message}</p>
        )}
      </div>

      {status.state === 'reauth' && (
        <div className="flex flex-col gap-2">
          <p className="text-sm">Masuk lagi dengan password akun terbaru:</p>
          <AccountLoginForm
            defaultServerUrl={summary.serverUrl}
            fixedEmail={summary.email ?? ''}
            submitLabel="Masuk lagi"
          />
        </div>
      )}
      {status.state === 'revoked' && <RevokedChoice />}

      {ent && (
        <div className="flex flex-col gap-1 text-sm" data-testid="plan">
          <div>
            Paket <b>{ent.plan.name}</b>
            {ent.status === 'trialing' && ent.trialEndsAt && (
              <span className="text-muted-foreground">
                {' '}
                · trial sampai {new Date(ent.trialEndsAt).toLocaleDateString()}
              </span>
            )}
          </div>
          <div className="text-xs text-muted-foreground">
            {(
              [
                ['host', ent.usage.hosts, ent.limits.maxHosts],
                ['key', ent.usage.keys, ent.limits.maxKeys],
                ['snippet', ent.usage.snippets, ent.limits.maxSnippets],
                ['tunnel', ent.usage.forwards, ent.limits.maxForwards],
                ['perangkat', ent.usage.devices, ent.limits.maxDevices]
              ] as const
            )
              .map(([l, u, m]) => `${u}${m === null ? '' : ` / ${m}`} ${l}`)
              .join(' · ')}
          </div>
        </div>
      )}

      {devices && (
        <div className="flex flex-col gap-2">
          <h3 className="text-xs font-semibold text-muted-foreground uppercase">Perangkat</h3>
          <ul className="flex flex-col gap-1" data-testid="devices">
            {devices.map((d) => (
              <li key={d.id} className="flex items-center gap-3 text-sm">
                <span className="min-w-0 flex-1">
                  {d.name}{' '}
                  <span className="text-muted-foreground">
                    ({d.platform}
                    {d.current ? ', perangkat ini' : ''}) · {timeAgo(d.lastSeenAt)}
                  </span>
                </span>
                {!d.current && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      const r = await window.api.account.revokeDevice(d.id)
                      if (!r.ok) useToasts.getState().push(r.error)
                      setReloadKey((k) => k + 1)
                    }}
                  >
                    <MonitorX />
                    Cabut
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {conflicts.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="flex items-center gap-1 text-xs font-semibold text-muted-foreground uppercase">
            <History className="size-3.5" /> Riwayat konflik (30 hari)
          </h3>
          <ul className="flex flex-col gap-1" data-testid="conflicts">
            {conflicts.map((c) => (
              <li key={c.id} className="flex items-center gap-3 text-sm">
                <span className="min-w-0 flex-1">
                  {c.label}{' '}
                  <span className="text-muted-foreground">
                    ({c.type},{' '}
                    {c.loser === 'rejected'
                      ? 'fingerprint berbeda, tidak diterapkan'
                      : `versi ${c.loser === 'local' ? 'perangkat ini' : 'perangkat lain'} kalah`}{' '}
                    · {timeAgo(c.createdAt)})
                  </span>
                </span>
                {c.restorable && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      const r = window.api.account.restoreConflict(c.id)
                      const res = await r
                      useToasts
                        .getState()
                        .push(res.ok ? 'Versi dipulihkan.' : res.error, res.ok ? 'info' : 'error')
                      setReloadKey((k) => k + 1)
                    }}
                  >
                    Pulihkan
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => setRotateOpen(true)} disabled={!online}>
          <ShieldCheck />
          Recovery key akun baru
        </Button>
        <Button variant="outline" size="sm" onClick={() => setLogoutOpen(true)}>
          <LogOut />
          Keluar dari akun
        </Button>
      </div>

      <Dialog open={rotateOpen} onOpenChange={(o) => !o && setRotateOpen(false)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Recovery key akun baru</DialogTitle>
            <DialogDescription>
              Recovery key lama tidak berlaku lagi setelah kamu menekan Selesai.
            </DialogDescription>
          </DialogHeader>
          <RotateRecovery onDone={() => setRotateOpen(false)} />
        </DialogContent>
      </Dialog>
      <Dialog open={logoutOpen} onOpenChange={setLogoutOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Keluar dari akun</DialogTitle>
            <DialogDescription>
              Perangkat ini berhenti sync. Pilih apa yang terjadi dengan datanya.
            </DialogDescription>
          </DialogHeader>
          <LogoutForm onDone={() => setLogoutOpen(false)} />
        </DialogContent>
      </Dialog>
    </div>
  )
}

function RotateRecovery({ onDone }: { onDone: () => void }): React.JSX.Element {
  const [password, setPassword] = useState('')
  const [draft, setDraft] = useState<RecoveryKeyDraft | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (draft) {
    return (
      <RecoveryKeyPanel
        intro={ACCOUNT_RECOVERY_INTRO}
        source={{
          draft,
          save: () => window.api.account.saveRecovery(),
          confirm: (g) => window.api.account.confirmRecovery(g)
        }}
        onCancel={onDone}
        onDone={() => {
          void useVaultStore.getState().refreshInfo()
          useToasts.getState().push('Recovery key akun baru aktif.', 'info')
          onDone()
        }}
      />
    )
  }
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault()
        const r = await window.api.account.rotateRecovery(password)
        if (!r.ok) return setError(r.error)
        setDraft(r.value)
      }}
    >
      <Label htmlFor="rot-pw">Password akun</Label>
      <Input
        id="rot-pw"
        type="password"
        autoFocus
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" disabled={!password}>
        Lanjut
      </Button>
    </form>
  )
}

function LogoutForm({ onDone }: { onDone: () => void }): React.JSX.Element {
  const [mode, setMode] = useState<'keep' | 'wipe'>('keep')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await window.api.account.logout(mode === 'keep' ? { mode, password } : { mode })
      if (!r.ok) return setError(r.error)
      await Promise.all([useAccountStore.getState().load(), useVaultStore.getState().refreshInfo()])
      onDone()
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 text-sm">
      <label className="flex items-start gap-2">
        <input
          type="radio"
          name="logout"
          checked={mode === 'keep'}
          onChange={() => setMode('keep')}
          className="mt-1"
        />
        <span>
          <b>Simpan data di perangkat ini</b> sebagai vault lokal dengan master password baru.
        </span>
      </label>
      {mode === 'keep' && (
        <Input
          type="password"
          aria-label="Master password lokal baru"
          placeholder="Master password lokal baru"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      )}
      <label className="flex items-start gap-2">
        <input
          type="radio"
          name="logout"
          checked={mode === 'wipe'}
          onChange={() => setMode('wipe')}
          className="mt-1"
        />
        <span>
          <b>Hapus semua data akun dari perangkat ini.</b> Data di akun & perangkat lain tidak
          terpengaruh.
        </span>
      </label>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <Button
        type="submit"
        variant={mode === 'wipe' ? 'destructive' : 'default'}
        disabled={busy || (mode === 'keep' && password.length < 8)}
      >
        Keluar
      </Button>
    </form>
  )
}

function RevokedChoice(): React.JSX.Element {
  return (
    <div
      className="flex flex-col gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-3 text-sm"
      data-testid="revoked"
    >
      <p>Akses perangkat ini ke akun dicabut dari perangkat lain. Sync berhenti.</p>
      <LogoutForm onDone={() => undefined} />
    </div>
  )
}
