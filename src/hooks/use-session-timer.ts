import { useCallback, useEffect, useRef, useState } from 'react'

import { advanceExamClock } from '@/domain/exam.ts'
import type { ForegroundClock } from '@/domain/exam.ts'

interface SessionTimerOptions {
  sessionKey: string
  running: boolean
  mode: 'practice' | 'exam'
  deadline: string | null
  position: number
  initialDurations: readonly number[]
  onTimeout: () => void
}

function initialClock(): ForegroundClock {
  return { accumulated_ms: 0, last_at: globalThis.performance.now(), idle_ms: 0, hidden: document.hidden }
}

export function useSessionTimer(options: SessionTimerOptions) {
  const { sessionKey, running, mode, deadline, position, initialDurations, onTimeout } = options
  const [remainingMs, setRemainingMs] = useState(0)
  const durations = useRef<number[]>([])
  const remaining = useRef(0)
  const positionRef = useRef(position)
  const runningRef = useRef(running)
  const clock = useRef<ForegroundClock>(initialClock())
  const initialized = useRef<string | null>(null)
  const timeoutCallback = useRef(onTimeout)
  const timedOut = useRef(false)
  useEffect(() => { positionRef.current = position }, [position])
  useEffect(() => { runningRef.current = running }, [running])
  useEffect(() => { timeoutCallback.current = onTimeout }, [onTimeout])

  useEffect(() => {
    if (!running || initialized.current === sessionKey) return
    initialized.current = sessionKey
    durations.current = [...initialDurations]
    clock.current = initialClock()
    timedOut.current = false
  }, [initialDurations, running, sessionKey])

  const sample = useCallback((active = false) => {
    if (!runningRef.current || initialized.current === null) return
    const previous = clock.current.accumulated_ms
    clock.current = advanceExamClock(clock.current, {
      now: globalThis.performance.now(),
      hidden: document.hidden,
      active,
    })
    const elapsed = clock.current.accumulated_ms - previous
    const index = positionRef.current
    durations.current[index] = Math.max(0, (durations.current[index] ?? 0) + elapsed)
  }, [])

  useEffect(() => {
    if (!running) return
    const onActivity = () => sample(true)
    const onVisibility = () => sample(false)
    document.addEventListener('pointerdown', onActivity)
    document.addEventListener('keydown', onActivity)
    document.addEventListener('visibilitychange', onVisibility)
    const interval = globalThis.setInterval(() => sample(false), 1000)
    return () => {
      globalThis.clearInterval(interval)
      document.removeEventListener('pointerdown', onActivity)
      document.removeEventListener('keydown', onActivity)
      document.removeEventListener('visibilitychange', onVisibility)
      sample(false)
    }
  }, [running, sample])

  useEffect(() => {
    if (!running || mode !== 'exam' || !deadline) return
    const update = () => {
      const value = Math.max(0, Date.parse(deadline) - Date.now())
      remaining.current = value
      setRemainingMs(value)
      if (value === 0 && !timedOut.current) {
        timedOut.current = true
        timeoutCallback.current()
      }
    }
    update()
    const interval = globalThis.setInterval(update, 500)
    return () => globalThis.clearInterval(interval)
  }, [deadline, mode, running])

  return { durations, remaining, remainingMs, sample }
}
