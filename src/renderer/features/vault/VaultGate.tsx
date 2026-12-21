import { useEffect, type ReactNode } from 'react'
import { useHostsStore } from '@renderer/stores/hosts'
import { useSessionsStore } from '@renderer/stores/sessions'
import { closeAllSftpLocal } from '@renderer/features/sftp/actions'
import { useForwardsStore } from '@renderer/stores/forwards'
import { useSnippetsStore } from '@renderer/stores/snippets'
import { subscribeVault, useVaultStore } from '@renderer/stores/vault'
import { SetupScreen } from './SetupScreen'
import { UnlockScreen } from './UnlockScreen'

/** Hanya merender `children` saat vault terbuka. */
export function VaultGate({ children }: { children: ReactNode }): React.JSX.Element | null {
  const status = useVaultStore((s) => s.status)

  useEffect(() => subscribeVault(), [])

  // Buang data yang sudah dimuat saat vault terkunci.
  useEffect(() => {
    if (status !== 'unlocked') {
      useHostsStore.setState({ hosts: [], groups: [], keys: [], loaded: false })
      closeAllSftpLocal()
      useForwardsStore.setState({ forwards: [], loaded: false })
      useSnippetsStore.setState({ snippets: [], loaded: false })
      useSessionsStore.getState().closeAllLocal()
    }
  }, [status])

  if (status === null) return null
  if (status === 'uninitialized') return <SetupScreen />
  if (status === 'locked') return <UnlockScreen />
  return <>{children}</>
}
