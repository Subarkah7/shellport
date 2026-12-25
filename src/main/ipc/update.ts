import { shell } from 'electron'
import { z } from 'zod'
import { IpcChannels } from '../../shared/channels'
import { InstallUpdateSchema, SetAutoCheckSchema } from '../../shared/update'
import { releaseUrl } from '../update/policy'
import type { UpdateService } from '../update/update-service'
import { handle } from './handle'

/** Tidak memakai guard vault: status update tidak berisi data pengguna. */
export function registerUpdateIpc(updates: UpdateService): void {
  handle(IpcChannels.updateState, z.undefined(), () => updates.getState())
  handle(IpcChannels.updateCheck, z.undefined(), () => updates.check())
  handle(IpcChannels.updateInstall, InstallUpdateSchema, ({ force }) => updates.install(force))
  handle(IpcChannels.updateSetAutoCheck, SetAutoCheckSchema, ({ enabled }) =>
    updates.setAutoCheck(enabled)
  )
  handle(IpcChannels.updateOpenRelease, z.undefined(), async () => {
    await shell.openExternal(releaseUrl(updates.getState().latestVersion))
  })
}
