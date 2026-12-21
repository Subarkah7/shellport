import * as React from 'react'
import { cn } from '@renderer/lib/utils'

function Label({ className, ...props }: React.ComponentProps<'label'>): React.JSX.Element {
  return (
    <label
      data-slot="label"
      className={cn('text-sm font-medium leading-none select-none', className)}
      {...props}
    />
  )
}

export { Label }
