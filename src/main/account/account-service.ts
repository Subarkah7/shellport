import { count, desc, eq, max, sql } from 'drizzle-orm'
import type {
  AccountLoginResult,
  AccountSummary,
  ConflictSummary,
  DeviceSummary,
  Entitlements,
  LoginResponse,
  PreloginResponse,
  RecoverStartResponse,
  SessionTokens,
  SyncStatus
} from '../../shared/account'
import type { Result } from '../../shared/ipc'
import type { PullResponse, PushRecord, PushResponse, SyncTransport } from '../../shared/sync'
import type { RecoveryKeyDraft } from '../../shared/vault'
import type { Db } from '../db/client'
import {
  groups,
  hosts,
  knownHosts,
  portForwards,
  snippets,
  sshKeys,
  syncChanges,
  syncConflicts,
  syncRecords,
  syncState,
  vaultMeta
} from '../db/schema'
import { getSetting, setSetting, SettingKeys } from '../db/settings'
import { PayloadSchemas, applyUpsert, type AnyPayload } from '../sync/entities'
import { SyncEngine } from '../sync/sync-engine'
import {
  formatRecoveryKey,
  normalizeRecoveryInput,
  parseRecoveryKey,
  recoveryGroup
} from '../vault/recovery-key'
import type { Vault } from '../vault/vault'
import {
  DEFAULT_ACCOUNT_KDF,
  buildPasswordChange,
  buildRecoverFinish,
  buildRecoveryRotation,
  buildRegistration,
  derivePasswordKeys,
  recoveryKeys,
  unwrapAk
} from './account-crypto'
import { ApiClient, ApiError, type FetchLike } from './api-client'

/** Disimpan di tabel settings (bukan rahasia, kecuali refreshEnc yang dienkripsi vault). */
interface StoredAccount {
  serverUrl: string
  email: string
  deviceId: string
  refreshEnc: string | null
}

export interface AccountServiceDeps {
  db: Db
  vault: Vault
  device: { name: string; platform: string }
  /** URL server default (env SHELLPORT_SYNC_URL). */
  defaultServerUrl: string
  fetch?: FetchLike
  now?: () => number
  kdf?: typeof DEFAULT_ACCOUNT_KDF
  onStatus?: (s: AccountSummary) => void
  /** Data lokal berubah karena sync → renderer memuat ulang. */
  onDataChanged?: () => void
  log?: (msg: string) => void
  logError?: (msg: string, err: unknown) => void
}

const TICK_MS = 1000
const LOCAL_DEBOUNCE_MS = 1500
const PERIODIC_MS = 30_000
const MAX_BACKOFF_MS = 60_000

function fail<T>(error: string): Result<T> {
  return { ok: false, error }
}

/**
 * Akun & sync di main process (M13). Tanpa Electron: diuji langsung melawan server sungguhan.
 * Rahasia (password, AK, token) hanya hidup di sini; ke renderer hanya ringkasan.
 */
export class AccountService {
  private access: { token: string; expiresAt: number } | null = null
  /** Refresh yang sedang berjalan: dipakai bersama (refresh token dipakai dua kali = dicabut server). */
  private refreshing: Promise<string> | null = null
  /** Selama login/menautkan: penjadwal ditahan (vault terbuka lebih dulu sebelum token tersimpan). */
  private loggingIn = false
  private status: SyncStatus = {
    state: 'disabled',
    lastSyncAt: null,
    pending: 0,
    limitExceeded: 0,
    message: null
  }
  private timer: ReturnType<typeof setInterval> | null = null
  private syncing: Promise<void> | null = null
  private backoffUntil = 0
  private backoffMs = 0
  /** Recovery key yang sedang ditampilkan (registrasi / ganti), menunggu konfirmasi. */
  private recoveryDraft: {
    entropy: Buffer
    formatted: string
    confirmGroup: number
    commit: () => Promise<Result<null>>
  } | null = null
  private readonly now: () => number

  constructor(private readonly deps: AccountServiceDeps) {
    this.now = deps.now ?? Date.now
  }

  // ── status ─────────────────────────────────────────────────────────────────

  private stored(): StoredAccount | null {
    return getSetting<StoredAccount | null>(this.deps.db, SettingKeys.account, null)
  }

  private save(a: StoredAccount | null): void {
    if (a) setSetting(this.deps.db, SettingKeys.account, a)
    else this.deps.db.run(sql`DELETE FROM settings WHERE key = ${SettingKeys.account}`)
  }

  isLinked(): boolean {
    return !!this.stored() && this.deps.vault.info()?.mode === 'account'
  }

  summary(): AccountSummary {
    const a = this.stored()
    const linked = this.isLinked()
    return {
      linked,
      serverUrl: a?.serverUrl ?? this.deps.defaultServerUrl,
      email: a?.email ?? null,
      deviceId: a?.deviceId ?? null,
      status: linked
        ? { ...this.status, pending: this.pendingCount() }
        : { ...this.status, state: 'disabled' }
    }
  }

  private pendingCount(): number {
    return this.deps.db.select({ n: count() }).from(syncChanges).get()?.n ?? 0
  }

  private setStatus(patch: Partial<SyncStatus>): void {
    this.status = { ...this.status, ...patch }
    this.deps.onStatus?.(this.summary())
  }

  // ── penjadwal ──────────────────────────────────────────────────────────────

  /** Dipanggil saat vault terbuka. */
  start(): void {
    if (this.timer || this.loggingIn || !this.isLinked()) return
    if (this.status.state === 'disabled') this.setStatus({ state: 'idle', message: null })
    this.timer = setInterval(() => void this.tick(), TICK_MS)
    void this.syncNow()
  }

  /** Dipanggil saat vault terkunci: hentikan sync & lupakan token akses. */
  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.access = null
    this.recoveryDraft?.entropy.fill(0)
    this.recoveryDraft = null
  }

  /** Hentikan dan tunggu sync yang sedang berjalan (app ditutup / test). */
  async dispose(): Promise<void> {
    this.stop()
    await this.syncing?.catch(() => undefined)
  }

  /** Jendela mendapat fokus → tarik perubahan dari perangkat lain. */
  onFocus(): void {
    if (this.timer && this.now() - (this.status.lastSyncAt ?? 0) > 5000) void this.syncNow()
  }

  private lastPending = -1

  private async tick(): Promise<void> {
    if (this.syncing || !this.deps.vault.isUnlocked() || !this.isLinked()) return
    // Beri tahu UI bila jumlah perubahan yang menunggu berubah (indikator di sidebar).
    const pending = this.pendingCount()
    if (pending !== this.lastPending) {
      this.lastPending = pending
      this.deps.onStatus?.(this.summary())
    }
    if (['upgrade', 'reauth', 'revoked'].includes(this.status.state)) return
    const t = this.now()
    if (t < this.backoffUntil) return
    const last = this.deps.db
      .select({ m: max(syncChanges.changedAt) })
      .from(syncChanges)
      .get()?.m
    const localDue = last !== null && last !== undefined && t - last >= LOCAL_DEBOUNCE_MS
    const periodicDue = t - (this.status.lastSyncAt ?? 0) >= PERIODIC_MS
    if (localDue || periodicDue) await this.syncNow()
  }

  /** Sync sekarang (tombol "Sync sekarang" / pemicu otomatis). */
  syncNow(): Promise<void> {
    if (this.loggingIn || !this.isLinked() || !this.deps.vault.isUnlocked())
      return Promise.resolve()
    this.syncing ??= this.runSync().finally(() => {
      this.syncing = null
    })
    return this.syncing
  }

  private async runSync(): Promise<void> {
    const key = this.deps.vault.accountKey()
    if (!key) return
    this.setStatus({ state: 'syncing' })
    let limitExceeded = 0
    const transport: SyncTransport = {
      pull: async (since) =>
        (await this.authed<PullResponse>('GET', `/sync/records?since=${since}`)).body,
      push: async (records: PushRecord[]) => {
        const r = await this.authed<PushResponse>('POST', '/sync/records', { records }, [409])
        limitExceeded = r.body.rejected?.length ?? 0
        return r.body
      }
    }
    try {
      const engine = new SyncEngine({
        db: this.deps.db,
        vault: this.deps.vault,
        syncKey: key,
        transport,
        now: this.now,
        log: this.deps.log
      })
      const res = await engine.sync()
      this.backoffMs = 0
      this.backoffUntil = 0
      this.setStatus({
        state: 'idle',
        lastSyncAt: this.now(),
        limitExceeded,
        message: limitExceeded
          ? `${limitExceeded} item belum tersinkron karena batas paket tercapai.`
          : null
      })
      if (res.applied > 0) this.deps.onDataChanged?.()
    } catch (e) {
      this.handleSyncError(e)
    } finally {
      key.fill(0)
    }
  }

  private handleSyncError(e: unknown): void {
    if (e instanceof ApiError) {
      if (e.code === 'network' || e.status >= 500) {
        this.backoffMs = Math.min(MAX_BACKOFF_MS, this.backoffMs ? this.backoffMs * 2 : 5000)
        this.backoffUntil = this.now() + this.backoffMs
        this.setStatus({
          state: 'offline',
          message: 'Offline — perubahan disimpan dan dikirim saat tersambung lagi.'
        })
        return
      }
      if (e.code === 'sync_not_enabled') {
        this.setStatus({ state: 'upgrade', message: e.message })
        return
      }
      if (e.code === 'device_revoked') {
        this.access = null
        this.setStatus({
          state: 'revoked',
          message: 'Akses perangkat ini dicabut dari perangkat lain.'
        })
        return
      }
      if (e.status === 401) {
        this.access = null
        this.setStatus({
          state: 'reauth',
          message: 'Password akun berubah atau sesi berakhir. Masuk lagi untuk melanjutkan sync.'
        })
        return
      }
    }
    this.deps.logError?.('sync', e)
    this.backoffMs = Math.min(MAX_BACKOFF_MS, this.backoffMs ? this.backoffMs * 2 : 5000)
    this.backoffUntil = this.now() + this.backoffMs
    this.setStatus({ state: 'error', message: 'Sync gagal. Akan dicoba lagi otomatis.' })
  }

  // ── HTTP dengan token ──────────────────────────────────────────────────────

  private api(serverUrl?: string): ApiClient {
    const url = serverUrl ?? this.stored()?.serverUrl ?? this.deps.defaultServerUrl
    if (!url) throw new ApiError(0, 'network', 'Alamat server sync belum diatur.')
    return new ApiClient(url, this.deps.fetch)
  }

  private async accessToken(): Promise<string> {
    if (this.access && this.access.expiresAt - 30_000 > this.now()) return this.access.token
    this.refreshing ??= (async () => {
      const a = this.stored()
      if (!a?.refreshEnc) throw new ApiError(401, 'unauthorized', 'Silakan masuk lagi.')
      const refreshToken = this.deps.vault.decrypt(a.refreshEnc)
      const r = await this.api().request<SessionTokens>('POST', '/auth/refresh', {
        body: { refreshToken }
      })
      this.storeTokens(r.body)
      return r.body.accessToken
    })().finally(() => {
      this.refreshing = null
    })
    return this.refreshing
  }

  private storeTokens(t: SessionTokens): void {
    this.access = { token: t.accessToken, expiresAt: this.now() + t.expiresIn * 1000 }
    const a = this.stored()
    if (a) this.save({ ...a, refreshEnc: this.deps.vault.encrypt(t.refreshToken) })
  }

  private async authed<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
    okStatuses?: number[]
  ): Promise<{ status: number; body: T }> {
    const call = async (): Promise<{ status: number; body: T }> =>
      this.api().request<T>(method, path, { body, token: await this.accessToken(), okStatuses })
    try {
      return await call()
    } catch (e) {
      // Access token ditolak (mis. kedaluwarsa lebih cepat): refresh sekali lalu ulangi.
      if (e instanceof ApiError && e.status === 401 && e.code === 'unauthorized' && this.access) {
        this.access = null
        return call()
      }
      throw e
    }
  }

  private friendly<T>(e: unknown): Result<T> {
    if (e instanceof ApiError) return fail(e.message)
    this.deps.logError?.('account', e)
    return fail('Terjadi kesalahan. Coba lagi.')
  }

  // ── daftar & masuk ─────────────────────────────────────────────────────────

  /**
   * Daftar akun baru. Recovery key ditampilkan lebih dulu; setelah dikonfirmasi pengguna perlu
   * memverifikasi email lalu masuk (`login`) untuk menautkan vault.
   */
  async register(
    serverUrl: string,
    email: string,
    password: string
  ): Promise<Result<RecoveryKeyDraft>> {
    try {
      const reg = await buildRegistration(email, password, this.deps.kdf ?? DEFAULT_ACCOUNT_KDF)
      await this.api(serverUrl).request('POST', '/auth/register', { body: reg.request })
      reg.ak.fill(0)
      this.save({ serverUrl, email, deviceId: '', refreshEnc: null })
      return {
        ok: true,
        value: this.draftRecovery(reg.recoveryEntropy, async () => ({ ok: true, value: null }))
      }
    } catch (e) {
      return this.friendly(e)
    }
  }

  async resendVerification(): Promise<Result<null>> {
    const a = this.stored()
    if (!a) return fail('Belum ada akun.')
    try {
      await this.api().request('POST', '/auth/resend-verification', { body: { email: a.email } })
      return { ok: true, value: null }
    } catch (e) {
      return this.friendly(e)
    }
  }

  /**
   * Masuk ke akun lalu tautkan vault:
   * - vault belum ada → vault baru dari akun;
   * - vault lokal terbuka → data dienkripsi ulang ke AK lalu diunggah (digabung dengan akun);
   * - vault akun (masuk lagi) → pembungkus AK diperbarui bila password berubah.
   */
  async login(
    serverUrl: string,
    email: string,
    password: string,
    replaceDeviceId?: string
  ): Promise<Result<AccountLoginResult>> {
    const { vault } = this.deps
    const info = vault.info()
    if (info && info.mode === 'local' && !vault.isUnlocked()) return fail('Buka vault dulu.')
    if (this.loggingIn) return fail('Sedang masuk. Tunggu sebentar.')
    this.loggingIn = true
    try {
      return await this.loginInner(serverUrl, email, password, replaceDeviceId, info)
    } finally {
      this.loggingIn = false
    }
  }

  private async loginInner(
    serverUrl: string,
    email: string,
    password: string,
    replaceDeviceId: string | undefined,
    info: ReturnType<Vault['info']>
  ): Promise<Result<AccountLoginResult>> {
    const { vault } = this.deps
    try {
      const api = this.api(serverUrl)
      const pre = (
        await api.request<PreloginResponse>('POST', '/auth/prelogin', { body: { email } })
      ).body
      const keys = await derivePasswordKeys(password, pre.salt, pre.kdf)
      const prev = this.stored()
      let res: LoginResponse
      try {
        res = (
          await api.request<LoginResponse>('POST', '/auth/login', {
            body: {
              email,
              authKey: keys.authKey.toString('base64'),
              device: this.deps.device,
              ...(prev?.deviceId && prev.email === email ? { deviceId: prev.deviceId } : {}),
              ...(replaceDeviceId ? { replaceDeviceId } : {})
            }
          })
        ).body
      } catch (e) {
        if (e instanceof ApiError && e.code === 'device_limit') {
          return {
            ok: true,
            value: {
              kind: 'device_limit',
              message: e.message,
              devices: (e.body['devices'] ?? []) as DeviceSummary[]
            }
          }
        }
        if (e instanceof ApiError && e.code === 'email_unverified') {
          return { ok: true, value: { kind: 'unverified', message: e.message } }
        }
        throw e
      }
      const ak = unwrapAk(keys.wrapKey, res.wrappedAk)
      keys.wrapKey.fill(0)
      keys.authKey.fill(0)
      const wrap = {
        salt: res.salt,
        kdf: res.kdf,
        wrappedAk: res.wrappedAk,
        wrappedAkRecovery: res.wrappedAkRecovery
      }
      try {
        if (!info) {
          vault.createAccountVault(ak, wrap)
        } else if (info.mode === 'local') {
          vault.linkAccount(ak, wrap)
          this.resetSyncTables()
          new SyncEngine({
            db: this.deps.db,
            vault,
            syncKey: ak,
            transport: noTransport
          }).enqueueAll()
        } else {
          try {
            vault.updateAccountWrap(ak, wrap)
          } catch {
            return fail('Akun ini berbeda dengan akun yang tertaut di perangkat ini.')
          }
        }
      } finally {
        ak.fill(0)
      }
      this.save({ serverUrl, email, deviceId: res.deviceId, refreshEnc: null })
      this.storeTokens(res)
      this.backoffUntil = 0
      this.setStatus({ state: 'idle', message: null })
      this.loggingIn = false
      this.start()
      void this.syncNow()
      return { ok: true, value: { kind: 'ok' } }
    } catch (e) {
      return this.friendly(e)
    }
  }

  // ── recovery key ───────────────────────────────────────────────────────────

  private draftRecovery(entropy: Buffer, commit: () => Promise<Result<null>>): RecoveryKeyDraft {
    this.recoveryDraft?.entropy.fill(0)
    const formatted = formatRecoveryKey(entropy)
    this.recoveryDraft = {
      entropy,
      formatted,
      confirmGroup: 1 + Math.floor(Math.random() * 8),
      commit
    }
    return { key: formatted, confirmGroup: this.recoveryDraft.confirmGroup }
  }

  async confirmRecovery(group: string): Promise<Result<null>> {
    const d = this.recoveryDraft
    if (!d) return fail('Recovery key tidak ditemukan. Mulai ulang.')
    if (normalizeRecoveryInput(group) !== recoveryGroup(d.formatted, d.confirmGroup)) {
      return fail(`Grup ke-${d.confirmGroup} tidak cocok.`)
    }
    const r = await d.commit()
    if (r.ok) {
      d.entropy.fill(0)
      this.recoveryDraft = null
    }
    return r
  }

  /** Teks recovery key untuk disimpan ke file (oleh IPC, lewat dialog). */
  recoveryDraftText(): string | null {
    return this.recoveryDraft?.formatted ?? null
  }

  /** Recovery key akun baru (butuh password saat ini & koneksi). */
  async rotateRecoveryKey(password: string): Promise<Result<RecoveryKeyDraft>> {
    const ak = this.deps.vault.accountKey()
    const meta = this.deps.db.select().from(vaultMeta).get()
    if (!ak || !meta || !this.isLinked()) return fail('Perangkat ini belum tertaut ke akun.')
    try {
      if (!(await this.deps.vault.checkAccountPassword(password)))
        return fail('Password akun salah.')
      const keys = await derivePasswordKeys(password, meta.salt, {
        name: 'argon2id',
        ...meta.argon2Params
      })
      const rot = buildRecoveryRotation(ak, keys.authKey)
      return {
        ok: true,
        value: this.draftRecovery(rot.recoveryEntropy, async () => {
          try {
            await this.authed('POST', '/auth/recovery-key', rot.request)
            const cur = this.deps.vault.accountKey()!
            try {
              this.deps.vault.updateAccountWrap(cur, {
                salt: meta.salt,
                kdf: { name: 'argon2id', ...meta.argon2Params },
                wrappedAk: meta.dekWrappedPw!,
                wrappedAkRecovery: rot.request.wrappedAkRecovery
              })
            } finally {
              cur.fill(0)
            }
            return { ok: true, value: null }
          } catch (e) {
            return this.friendly(e)
          }
        })
      }
    } catch (e) {
      return this.friendly(e)
    } finally {
      ak.fill(0)
    }
  }

  /**
   * Lupa password akun: recovery key → password baru di server, lalu vault lokal ikut diperbarui
   * (dan terbuka bila sebelumnya terkunci). Butuh koneksi ke server.
   */
  async recover(input: {
    serverUrl?: string
    email?: string
    recoveryKey: string
    newPassword: string
  }): Promise<Result<null>> {
    const a = this.stored()
    const email = input.email ?? a?.email
    const serverUrl = input.serverUrl ?? a?.serverUrl ?? this.deps.defaultServerUrl
    if (!email) return fail('Email akun belum diisi.')
    const parsed = parseRecoveryKey(input.recoveryKey)
    if (!parsed.ok) {
      return fail(
        parsed.error === 'checksum'
          ? 'Recovery key salah ketik. Periksa kembali setiap karakter.'
          : 'Format recovery key tidak valid (8 grup × 4 karakter).'
      )
    }
    try {
      const api = this.api(serverUrl)
      const start = await api.request<RecoverStartResponse>('POST', '/auth/recover/start', {
        body: { email, recoveryAuth: recoveryKeys(parsed.entropy).authKey.toString('base64') }
      })
      const fin = await buildRecoverFinish(
        email,
        parsed.entropy,
        start.body.wrappedAkRecovery,
        input.newPassword,
        this.deps.kdf ?? DEFAULT_ACCOUNT_KDF
      )
      await api.request('POST', '/auth/recover/finish', { body: fin.request })
      const info = this.deps.vault.info()
      if (info?.mode === 'account') {
        try {
          this.deps.vault.updateAccountWrap(fin.ak, {
            salt: fin.request.salt,
            kdf: fin.request.kdf,
            wrappedAk: fin.request.wrappedAk
          })
        } catch {
          return fail('Recovery key ini milik akun lain.')
        } finally {
          fin.ak.fill(0)
        }
      }
      fin.ak.fill(0)
      // Semua sesi berakhir setelah recovery: masuk lagi dengan password baru.
      const r = await this.login(serverUrl, email, input.newPassword)
      if (!r.ok) return r
      return { ok: true, value: null }
    } catch (e) {
      return this.friendly(e)
    } finally {
      parsed.entropy.fill(0)
    }
  }

  /** Ganti password akun (= master password di semua perangkat). */
  async changePassword(current: string, next: string): Promise<Result<null>> {
    const ak = this.deps.vault.accountKey()
    const meta = this.deps.db.select().from(vaultMeta).get()
    if (!ak || !meta || !this.isLinked()) return fail('Perangkat ini belum tertaut ke akun.')
    try {
      if (!(await this.deps.vault.checkAccountPassword(current))) {
        return fail('Master password saat ini salah.')
      }
      const kdf = { name: 'argon2id' as const, ...meta.argon2Params }
      const cur = await derivePasswordKeys(current, meta.salt, kdf)
      const body = await buildPasswordChange(
        ak,
        cur.authKey,
        next,
        this.deps.kdf ?? DEFAULT_ACCOUNT_KDF
      )
      await this.authed('POST', '/auth/change-password', body)
      this.deps.vault.updateAccountWrap(ak, {
        salt: body.salt,
        kdf: body.kdf,
        wrappedAk: body.wrappedAk
      })
      return { ok: true, value: null }
    } catch (e) {
      return this.friendly(e)
    } finally {
      ak.fill(0)
    }
  }

  // ── perangkat, paket, konflik ──────────────────────────────────────────────

  async devices(): Promise<Result<DeviceSummary[]>> {
    try {
      return { ok: true, value: (await this.authed<DeviceSummary[]>('GET', '/devices')).body }
    } catch (e) {
      return this.friendly(e)
    }
  }

  async revokeDevice(id: string): Promise<Result<null>> {
    try {
      await this.authed('DELETE', `/devices/${encodeURIComponent(id)}`)
      return { ok: true, value: null }
    } catch (e) {
      return this.friendly(e)
    }
  }

  async entitlements(): Promise<Result<Entitlements>> {
    try {
      return { ok: true, value: (await this.authed<Entitlements>('GET', '/me/entitlements')).body }
    } catch (e) {
      return this.friendly(e)
    }
  }

  conflicts(): ConflictSummary[] {
    return this.deps.db
      .select()
      .from(syncConflicts)
      .orderBy(desc(syncConflicts.createdAt))
      .limit(100)
      .all()
      .map((c) => {
        let label = c.entityKey
        try {
          const d = JSON.parse(this.deps.vault.decrypt(c.payloadEnc)) as Record<string, unknown>
          label = String(d['label'] ?? d['name'] ?? d['hostname'] ?? c.entityKey)
        } catch {
          /* tampilkan key saja */
        }
        return {
          id: c.id,
          type: c.entityType,
          label,
          loser: c.loser,
          createdAt: c.createdAt,
          restorable: c.entityType !== 'knownHost'
        }
      })
  }

  /** Pulihkan versi yang kalah sebagai perubahan lokal baru (ikut ter-sync). */
  restoreConflict(id: number): Result<null> {
    const c = this.deps.db.select().from(syncConflicts).where(eq(syncConflicts.id, id)).get()
    if (!c || c.entityType === 'knownHost') return fail('Versi ini tidak bisa dipulihkan.')
    const parsed = PayloadSchemas[c.entityType].safeParse(
      JSON.parse(this.deps.vault.decrypt(c.payloadEnc))
    )
    if (!parsed.success) return fail('Versi ini tidak bisa dipulihkan.')
    this.deps.db.transaction((tx) => {
      tx.run(sql`PRAGMA defer_foreign_keys = ON`)
      applyUpsert(
        tx as unknown as Db,
        this.deps.vault,
        c.entityType,
        parsed.data as AnyPayload,
        this.now()
      )
      tx.delete(syncConflicts).where(eq(syncConflicts.id, id)).run()
    })
    this.deps.onDataChanged?.()
    return { ok: true, value: null }
  }

  // ── keluar ─────────────────────────────────────────────────────────────────

  /**
   * Keluar dari akun. `keep`: data tetap sebagai vault lokal (password lokal baru, tanpa enkripsi
   * ulang). `wipe`: semua data akun dihapus dari perangkat ini (kembali ke layar setup).
   */
  async logout(mode: 'keep' | 'wipe', password?: string): Promise<Result<null>> {
    if (!this.isLinked()) return fail('Perangkat ini belum tertaut ke akun.')
    if (mode === 'keep') {
      if (!password || password.length < 8) return fail('Master password lokal minimal 8 karakter.')
      if (!this.deps.vault.isUnlocked()) return fail('Buka vault dulu.')
    }
    // Cabut perangkat di server (abaikan bila offline / sudah dicabut).
    try {
      if (this.status.state !== 'revoked') await this.authed('POST', '/auth/logout')
    } catch {
      /* tetap keluar secara lokal */
    }
    this.stop()
    this.save(null)
    this.resetSyncTables()
    if (mode === 'keep') {
      await this.deps.vault.convertToLocal(password!)
    } else {
      this.deps.db.transaction((tx) => {
        for (const t of [portForwards, hosts, sshKeys, groups, knownHosts, snippets])
          tx.delete(t).run()
        tx.delete(syncChanges).run()
        tx.delete(vaultMeta).run()
      })
      this.deps.vault.lock()
    }
    this.status = {
      state: 'disabled',
      lastSyncAt: null,
      pending: 0,
      limitExceeded: 0,
      message: null
    }
    this.deps.onStatus?.(this.summary())
    return { ok: true, value: null }
  }

  private resetSyncTables(): void {
    const { db } = this.deps
    db.delete(syncRecords).run()
    db.delete(syncConflicts).run()
    db.update(syncState).set({ cursor: 0, lastSyncAt: null }).where(eq(syncState.id, 1)).run()
  }
}

const noTransport: SyncTransport = {
  pull: async () => ({ records: [], cursor: 0, hasMore: false }),
  push: async () => ({ accepted: [], conflicts: [] })
}
