import { useEffect, useState } from 'react'

import { useLearning } from './learning-context.ts'

export function useCurrentBank() {
  const { bank, loadBank, contentLoading, error } = useLearning()
  const [localError, setLocalError] = useState<string | null>(null)

  useEffect(() => {
    if (!bank) void loadBank().catch((cause) => setLocalError(cause instanceof Error ? cause.message : String(cause)))
  }, [bank, loadBank])

  return { bank, loading: contentLoading && !bank, error: bank ? null : localError ?? error }
}
