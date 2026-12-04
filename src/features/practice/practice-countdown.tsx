import { useEffect, useRef, useState } from 'react'

import type { Question } from '@/domain/content.ts'

const limitsMs: Record<Question['type'], number> = {
  single_choice: 2 * 60_000,
  multiple_choice: 3 * 60_000,
  subjective: 15 * 60_000,
}

function restoreRemaining(storageKey: string, limit: number, initialElapsedMs: number): number {
  try {
    const value = sessionStorage.getItem(storageKey)
    if (value !== null && /^\d+$/.test(value) && Number(value) <= limit) return Number(value)
  } catch {
    // Storage can be unavailable in a restricted browser session.
  }
  return Math.max(0, limit - initialElapsedMs)
}

export function CountdownDisplay({ label, milliseconds }: { label: string; milliseconds: number }) {
  const seconds = Math.ceil(milliseconds / 1000)
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const display = [hours, minutes, seconds % 60].map((value) => String(value).padStart(2, '0')).join(':')
  return (
    <p role="timer" className="inline-flex items-baseline gap-2 rounded-xl bg-violet-100 px-3 py-2 text-violet-950">
      <span className="text-sm font-semibold">{label}</span>
      <span className="font-mono text-lg font-bold tabular-nums">{display}</span>
    </p>
  )
}

export function PracticeCountdown({ sessionId, question, running, initialElapsedMs }: {
  sessionId: string
  question: Question
  running: boolean
  initialElapsedMs: number
}) {
  const storageKey = `cpa:practice-timer:${sessionId}:${question.id}`
  const [remainingMs, setRemainingMs] = useState(() => restoreRemaining(storageKey, limitsMs[question.type], initialElapsedMs))
  const remaining = useRef(remainingMs)

  useEffect(() => {
    if (!running || remaining.current === 0) return
    let last = performance.now()
    let hidden = document.hidden
    const sample = () => {
      const now = performance.now()
      if (!hidden) remaining.current = Math.max(0, remaining.current - (now - last))
      last = now
      hidden = document.hidden
      return remaining.current
    }
    const interval = window.setInterval(() => {
      const value = sample()
      setRemainingMs(value)
      if (value === 0) window.clearInterval(interval)
    }, 250)
    const save = () => {
      const value = sample()
      try {
        sessionStorage.setItem(storageKey, String(Math.ceil(value)))
      } catch {
        // The current timer still works without storage.
      }
      return value
    }
    const onVisibility = () => setRemainingMs(save())
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', save)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', save)
      save()
    }
  }, [running, storageKey])

  return (
    <div className="grid justify-items-start gap-1">
      <CountdownDisplay label="本题剩余" milliseconds={remainingMs} />
      {running && remainingMs === 0 && <p role="status" className="text-xs text-slate-700">建议用时已到，可继续作答。</p>}
    </div>
  )
}
