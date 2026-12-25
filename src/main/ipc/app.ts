import { app } from 'electron'
import { z } from 'zod'
import { IpcChannels, type AppInfo } from '../../shared/ipc'
import { handle } from './handle'

export function registerAppIpc(): void {
  handle(IpcChannels.appInfo, z.undefined(), (): AppInfo => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    osVersion: process.getSystemVersion(),
    versions: {
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node
    }
  }))
}
