import { useEffect, useMemo, useState } from 'react'

import { reviewSchedule } from '@/domain/spaced-review.ts'
import { addDays } from '@/domain/stats.ts'
import { useLearning } from './learning-context.ts'
import { today } from './question-utils.ts'

export function useReviewSchedule() {
  const { manifest, projection } = useLearning()
  const [date, setDate] = useState(today)
  useEffect(() => {
    const update = () => setDate(today())
    const midnight = Date.parse(`${addDays(date, 1)}T00:00:00+08:00`)
    const timer = window.setTimeout(update, Math.max(0, midnight - Date.now()) + 100)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [date])
  const schedule = useMemo(() => manifest && projection ? reviewSchedule(manifest.questions, projection) : [], [manifest, projection])
  return { schedule, date }
}
