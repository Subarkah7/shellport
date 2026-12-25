import { useState } from 'react'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { useToasts } from '@renderer/lib/toast'
import { useVaultStore } from '@renderer/stores/vault'
import { RecoveryKeyPanel } from './RecoveryKeyPanel'

/** Dialog pembuatan recovery key (Settings). Panel di-mount ulang tiap dialog dibuka. */
export function RecoveryKeyDialog({
  open,
  onOpenChange
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  function close(): void {
    void window.api.vault.recovery.cancel()
    onOpenChange(false)
  }
  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Recovery key baru</DialogTitle>
          <DialogDescription>
            Recovery key lama (jika ada) tidak berlaku lagi setelah kamu menekan Selesai.
          </DialogDescription>
        </DialogHeader>
        <RecoveryKeyPanel
          onCancel={close}
          onDone={() => {
            useToasts.getState().push('Recovery key baru tersimpan di vault.', 'info')
            onOpenChange(false)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

/**
 * Pengingat sekali per sesi app untuk vault tanpa recovery key (mis. hasil migrasi v1).
 * Tidak muncul selama onboarding (langkah recovery key sudah wajib di sana).
 */
export function RecoveryReminder(): React.JSX.Element | null {
  const { info, onboardingRecovery, reminderDismissed, dismissReminder } = useVaultStore()
  const [creating, setCreating] = useState(false)
  if (
    !info ||
    info.mode === 'account' ||
    info.hasRecoveryKey ||
    onboardingRecovery ||
    reminderDismissed
  ) {
    return null
  }

  if (creating) {
    return <RecoveryKeyDialog open onOpenChange={(o) => !o && dismissReminder()} />
  }
  return (
    <Dialog open onOpenChange={(o) => !o && dismissReminder()}>
      <DialogContent className="sm:max-w-md" data-testid="recovery-reminder">
        <DialogHeader>
          <DialogTitle>Buat recovery key</DialogTitle>
          <DialogDescription>
            Vault ini belum punya recovery key. Jika master password terlupa, semua password dan SSH
            key yang tersimpan tidak bisa dipulihkan. Buat sekarang — hanya butuh satu menit.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={dismissReminder}>
            Nanti
          </Button>
          <Button onClick={() => setCreating(true)}>Buat recovery key</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
