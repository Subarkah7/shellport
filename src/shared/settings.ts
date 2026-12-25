import { z } from 'zod'

export const TERMINAL_THEMES = [
  'shellport-dark',
  'shellport-light',
  'dracula',
  'nord',
  'solarized-dark',
  'solarized-light'
] as const
export type TerminalThemeId = (typeof TERMINAL_THEMES)[number]

export const CURSOR_STYLES = ['block', 'underline', 'bar'] as const

export const TerminalSettingsSchema = z.object({
  theme: z.enum(TERMINAL_THEMES),
  fontFamily: z.string().trim().min(1).max(200),
  fontSize: z.number().int().min(8).max(32),
  cursorStyle: z.enum(CURSOR_STYLES),
  cursorBlink: z.boolean(),
  copyOnSelect: z.boolean(),
  autoReconnect: z.boolean()
})
export type TerminalSettings = z.infer<typeof TerminalSettingsSchema>

export const AUTO_LOCK_CHOICES = [0, 1, 5, 15, 30, 60] as const

export const AppSettingsSchema = z.object({
  terminal: TerminalSettingsSchema,
  /** 0 = tidak auto-lock saat idle (sleep/lock layar tetap mengunci). */
  autoLockMinutes: z
    .number()
    .int()
    .min(0)
    .max(24 * 60)
})
export type AppSettings = z.infer<typeof AppSettingsSchema>

export const DEFAULT_SETTINGS: AppSettings = {
  terminal: {
    theme: 'shellport-dark',
    fontFamily: 'Menlo, "SF Mono", Monaco, Consolas, "DejaVu Sans Mono", monospace',
    fontSize: 13,
    cursorStyle: 'block',
    cursorBlink: true,
    copyOnSelect: false,
    autoReconnect: true
  },
  autoLockMinutes: 15
}

export const UpdateSettingsSchema = z.object({
  terminal: TerminalSettingsSchema.partial().optional(),
  autoLockMinutes: AppSettingsSchema.shape.autoLockMinutes.optional()
})
export type UpdateSettingsInput = z.infer<typeof UpdateSettingsSchema>

/** Perintah UI yang dipicu dari menu aplikasi (accelerator) ke renderer. */
export const UI_COMMANDS = [
  'split-right',
  'split-down',
  'close-pane',
  'find',
  'reconnect',
  'next-tab',
  'prev-tab',
  'focus-next-pane',
  'go-home',
  'open-settings',
  'command-palette',
  'toggle-snippets',
  'about',
  'tab-1',
  'tab-2',
  'tab-3',
  'tab-4',
  'tab-5',
  'tab-6',
  'tab-7',
  'tab-8',
  'tab-9'
] as const
export type UiCommand = (typeof UI_COMMANDS)[number]
