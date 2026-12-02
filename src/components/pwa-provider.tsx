import { useEffect, useMemo } from 'react'
import type { ReactNode } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'

import { PwaContext } from '@/app/pwa-context.ts'

export function PwaProvider({ children }: { children: ReactNode }) {
  const { needRefresh: [needed, setNeeded], updateServiceWorker } = useRegisterSW()
  useEffect(() => {
    const serviceWorker = navigator.serviceWorker
    if (!serviceWorker) return
    const hadController = Boolean(serviceWorker.controller)
    let reloading = false
    const onControllerChange = () => {
      if (!hadController || reloading) return
      reloading = true
      globalThis.location.reload()
    }
    serviceWorker.addEventListener('controllerchange', onControllerChange)
    return () => serviceWorker.removeEventListener('controllerchange', onControllerChange)
  }, [])

  const value = useMemo(() => ({ needed, setNeeded, updateServiceWorker }), [needed, setNeeded, updateServiceWorker])
  return <PwaContext.Provider value={value}>{children}</PwaContext.Provider>
}
