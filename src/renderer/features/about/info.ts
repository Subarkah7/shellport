import type { AppInfo } from '@shared/ipc'

const PLATFORM_LABEL: Record<string, string> = {
  darwin: 'macOS',
  win32: 'Windows',
  linux: 'Linux'
}

export function platformLabel(platform: string): string {
  return PLATFORM_LABEL[platform] ?? platform
}

/** Teks "Salin info" untuk bug report — hanya versi & platform, tanpa data pengguna. */
export function aboutInfoText(info: AppInfo): string {
  return [
    `Shellport ${info.version}`,
    `Electron ${info.versions.electron}`,
    `Chrome ${info.versions.chrome}`,
    `Node ${info.versions.node}`,
    `OS ${platformLabel(info.platform)} ${info.osVersion} (${info.arch})`
  ].join('\n')
}
