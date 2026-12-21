import {
  AUTO_LOCK_CHOICES,
  CURSOR_STYLES,
  TERMINAL_THEMES,
  type TerminalSettings
} from '@shared/settings'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { cn } from '@renderer/lib/utils'
import { useSettingsStore } from '@renderer/stores/settings'
import { FONT_PRESETS, TERMINAL_THEME_PRESETS } from '@renderer/features/terminal/themes'
import { BackupSection } from './BackupSection'

const CURSOR_LABEL: Record<(typeof CURSOR_STYLES)[number], string> = {
  block: 'Blok ▇',
  underline: 'Garis bawah _',
  bar: 'Garis tegak ▏'
}

const isMac = navigator.platform.toLowerCase().includes('mac')
const M = isMac ? '⌘' : 'Ctrl+Shift+'
const SHORTCUTS: [string, string][] = [
  ['Split ke kanan', isMac ? '⌘D' : 'Ctrl+Shift+D'],
  ['Split ke bawah', isMac ? '⇧⌘D' : 'Ctrl+Shift+E'],
  ['Pane berikutnya', isMac ? '⌘]' : 'Ctrl+Shift+]'],
  ['Tutup pane / tab', `${M}W`],
  ['Cari di terminal', `${M}F`],
  ['Reconnect', isMac ? '⇧⌘R' : 'Ctrl+Shift+R'],
  ['Tab berikutnya / sebelumnya', isMac ? '⇧⌘] / ⇧⌘[' : 'Ctrl+Tab / Ctrl+Shift+Tab'],
  ['Pindah ke tab 1–9', isMac ? '⌘1 … ⌘9' : 'Alt+1 … Alt+9'],
  ['Copy / paste', isMac ? '⌘C / ⌘V' : 'Ctrl+Shift+C / Ctrl+Shift+V'],
  ['Ke halaman Hosts', isMac ? '⇧⌘H' : 'Ctrl+Shift+H'],
  ['Command palette', isMac ? '⌘K' : 'Ctrl+Shift+K'],
  ['Panel snippet', isMac ? '⇧⌘S' : 'Ctrl+Shift+S'],
  ['Lock vault', isMac ? '⇧⌘L' : 'Ctrl+Shift+L'],
  ['Settings', isMac ? '⌘,' : 'Ctrl+,']
]

export function SettingsView(): React.JSX.Element {
  const { settings, update } = useSettingsStore()
  const t = settings.terminal
  const setTerminal = (patch: Partial<TerminalSettings>): void => void update({ terminal: patch })
  const fontIsPreset = FONT_PRESETS.some((f) => f.value === t.fontFamily)

  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-8 p-6">
        <Section title="Tema terminal">
          <div
            className="grid grid-cols-2 gap-3 md:grid-cols-3"
            role="radiogroup"
            aria-label="Tema terminal"
          >
            {TERMINAL_THEMES.map((id) => {
              const p = TERMINAL_THEME_PRESETS[id]
              const th = p.theme
              return (
                <button
                  key={id}
                  role="radio"
                  aria-checked={t.theme === id}
                  data-theme-id={id}
                  onClick={() => setTerminal({ theme: id })}
                  className={cn(
                    'overflow-hidden rounded-lg border text-left transition',
                    t.theme === id ? 'ring-2 ring-sky-500' : 'hover:border-ring'
                  )}
                >
                  <div
                    className="px-3 py-2 font-mono text-[11px] leading-relaxed"
                    style={{ background: th.background, color: th.foreground }}
                  >
                    <div>
                      <span style={{ color: th.green }}>user@host</span>:
                      <span style={{ color: th.blue }}>~</span>$ ls
                    </div>
                    <div>
                      <span style={{ color: th.blue }}>app</span>{' '}
                      <span style={{ color: th.green }}>run.sh</span>{' '}
                      <span style={{ color: th.red }}>err</span>{' '}
                      <span style={{ color: th.yellow }}>warn</span>{' '}
                      <span style={{ color: th.magenta }}>lib</span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between px-3 py-1.5 text-xs">
                    <span className="font-medium">{p.label}</span>
                    <span className="text-muted-foreground">{p.light ? 'Light' : 'Dark'}</span>
                  </div>
                </button>
              )
            })}
          </div>
        </Section>

        <Section title="Font & cursor">
          <div className="grid grid-cols-6 gap-4">
            <Field label="Font" id="font-family" className="col-span-4">
              <Select
                value={fontIsPreset ? t.fontFamily : '__custom__'}
                onValueChange={(v) => v !== '__custom__' && setTerminal({ fontFamily: v })}
              >
                <SelectTrigger id="font-family" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FONT_PRESETS.map((f) => (
                    <SelectItem key={f.value} value={f.value}>
                      {f.label}
                    </SelectItem>
                  ))}
                  <SelectItem value="__custom__" disabled={fontIsPreset}>
                    Kustom
                  </SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Ukuran" id="font-size" className="col-span-2">
              <Input
                id="font-size"
                type="number"
                min={8}
                max={32}
                value={t.fontSize}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  if (Number.isInteger(n) && n >= 8 && n <= 32) setTerminal({ fontSize: n })
                }}
              />
            </Field>
            <Field label="Font kustom (CSS font-family)" id="font-custom" className="col-span-6">
              <Input
                id="font-custom"
                defaultValue={t.fontFamily}
                key={t.fontFamily}
                onBlur={(e) =>
                  e.target.value.trim() && setTerminal({ fontFamily: e.target.value.trim() })
                }
                className="font-mono text-xs"
              />
            </Field>
            <Field label="Gaya cursor" id="cursor-style" className="col-span-3">
              <Select
                value={t.cursorStyle}
                onValueChange={(v) =>
                  setTerminal({ cursorStyle: v as TerminalSettings['cursorStyle'] })
                }
              >
                <SelectTrigger id="cursor-style" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CURSOR_STYLES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {CURSOR_LABEL[c]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <div className="col-span-3 flex items-end">
              <Toggle
                id="cursor-blink"
                label="Cursor berkedip"
                checked={t.cursorBlink}
                onChange={(v) => setTerminal({ cursorBlink: v })}
              />
            </div>
          </div>
        </Section>

        <Section title="Perilaku">
          <div className="flex flex-col gap-3">
            <Toggle
              id="copy-on-select"
              label="Copy otomatis saat teks diseleksi"
              checked={t.copyOnSelect}
              onChange={(v) => setTerminal({ copyOnSelect: v })}
            />
            <Toggle
              id="auto-reconnect"
              label="Reconnect otomatis saat koneksi terputus (maks. 6 percobaan, jeda 1–30 detik)"
              checked={t.autoReconnect}
              onChange={(v) => setTerminal({ autoReconnect: v })}
            />
          </div>
        </Section>

        <Section title="Keamanan">
          <Field label="Kunci vault otomatis setelah idle" id="auto-lock" className="max-w-xs">
            <Select
              value={String(settings.autoLockMinutes)}
              onValueChange={(v) => void update({ autoLockMinutes: Number(v) })}
            >
              <SelectTrigger id="auto-lock" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {AUTO_LOCK_CHOICES.map((m) => (
                  <SelectItem key={m} value={String(m)}>
                    {m === 0 ? 'Tidak pernah' : m === 60 ? '1 jam' : `${m} menit`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <p className="text-xs text-muted-foreground">
            Vault juga terkunci saat laptop sleep atau layar dikunci. Mengunci vault menutup semua
            sesi SSH.
          </p>
        </Section>

        <Section title="Backup & pindah perangkat">
          <BackupSection />
        </Section>

        <Section title="Keyboard shortcut">
          <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-sm">
            {SHORTCUTS.map(([label, keys]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd>
                  <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-xs">
                    {keys}
                  </kbd>
                </dd>
              </div>
            ))}
          </dl>
        </Section>
      </div>
    </div>
  )
}

function Section({
  title,
  children
}: {
  title: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold">{title}</h2>
      {children}
    </section>
  )
}

function Field({
  label,
  id,
  className,
  children
}: {
  label: string
  id: string
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  )
}

function Toggle({
  id,
  label,
  checked,
  onChange
}: {
  id: string
  label: string
  checked: boolean
  onChange: (v: boolean) => void
}): React.JSX.Element {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-center gap-3 text-sm">
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative h-5 w-9 shrink-0 rounded-full transition-colors',
          checked ? 'bg-sky-500' : 'bg-muted-foreground/40'
        )}
      >
        <span
          className={cn(
            'absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow transition-transform',
            checked && 'translate-x-4'
          )}
        />
      </button>
      {label}
    </label>
  )
}
