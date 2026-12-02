import { useEffect, useState } from 'react'

import { computeStats, studyStreak, weeklyTrend } from '@/domain/stats.ts'
import type { DailyTrend, StudyStats } from '@/domain/stats.ts'

import { useLearning } from './learning-context.ts'
import { today } from './question-utils.ts'

export interface Statistics {
  stats: StudyStats
  trend: DailyTrend[]
  streak: number
}

export function useStatistics(): Statistics | null {
  const { events, manifest } = useLearning()
  const [value, setValue] = useState<Statistics | null>(null)

  useEffect(() => {
    let active = true
    const ids = manifest?.questions.map((question) => question.id) ?? []
    const date = today()
    void Promise.all([computeStats(events, ids), weeklyTrend(events, date), studyStreak(events, date)]).then(([stats, trend, streak]) => {
      if (active) setValue({ stats, trend, streak })
    })
    return () => { active = false }
  }, [events, manifest])

  return value
}
