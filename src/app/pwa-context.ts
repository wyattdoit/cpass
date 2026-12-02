import { createContext, useContext } from 'react'

export interface PwaContextValue {
  needed: boolean
  setNeeded(needed: boolean): void
  updateServiceWorker(reloadPage?: boolean): Promise<void>
}

export const PwaContext = createContext<PwaContextValue | null>(null)

export function usePwa(): PwaContextValue {
  const value = useContext(PwaContext)
  if (!value) throw new Error('usePwa 必须在 PwaProvider 内使用')
  return value
}
