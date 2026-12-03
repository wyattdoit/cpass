import { Card } from '@/components/ui/Card.tsx'

interface MonthTrendProps {
  days: readonly { date: string; count: number }[]
  monthLabel: string
  selectedDate: string
}

export function MonthTrend({ days, monthLabel, selectedDate }: MonthTrendProps) {
  return (
    <Card aria-labelledby="calendar-trend">
      <h2 id="calendar-trend" className="text-xl font-bold text-violet-950">刷题趋势</h2>
      {days.some(({ count }) => count > 0)
        ? <TrendPlot days={days} monthLabel={monthLabel} selectedDate={selectedDate} />
        : <p className="mt-3 text-sm text-slate-600">本月暂无作答记录。</p>}
    </Card>
  )
}

function TrendPlot({ days, monthLabel, selectedDate }: MonthTrendProps) {
  const step = Math.ceil(Math.max(...days.map(({ count }) => count)) / 2)
  const maxCount = step * 2
  const lastIndex = days.length - 1
  const xPercent = (index: number) => index / Math.max(lastIndex, 1) * 100
  const points = days.map((day, index) => ({
    ...day,
    x: xPercent(index),
    y: (maxCount - day.count) / maxCount * 100,
  }))
  const selected = points.find(({ date }) => date === selectedDate)
  const marker = selected ?? (days.length === 1 ? points[0] : undefined)
  const tickIndexes = new Set([0, Math.floor(lastIndex / 2), lastIndex])

  return (
    <>
      <p className="mt-1 text-sm tabular-nums text-slate-600">
        {selected
          ? <><time dateTime={selected.date}>{Number(selected.date.slice(-2))} 日</time> · {selected.count} 次作答</>
          : '每日有效作答次数'}
      </p>
      <div role="img" aria-label={`${monthLabel}每日有效作答次数折线图`} className="mt-6 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 pr-3">
        <div aria-hidden="true" className="relative text-right text-xs tabular-nums text-slate-600">
          <span className="invisible">{maxCount}</span>
          {[maxCount, step, 0].map((count, index) => (
            <span key={count} className="absolute right-0 -translate-y-1/2" style={{ top: `${index * 50}%` }}>{count}</span>
          ))}
        </div>
        <div aria-hidden="true" className="relative h-32 sm:h-40">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="size-full overflow-visible">
            {[0, 50, 100].map((y) => (
              <line key={y} x1="0" x2="100" y1={y} y2={y} vectorEffect="non-scaling-stroke" className="stroke-slate-300" />
            ))}
            <polyline
              points={points.map(({ x, y }) => `${x},${y}`).join(' ')}
              fill="none"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              className="stroke-violet-700"
            />
          </svg>
          {marker && (
            <span className="absolute size-3 -translate-1/2 rounded-full border-2 border-white bg-violet-700" style={{ left: `${marker.x}%`, top: `${marker.y}%` }} />
          )}
        </div>
        <div aria-hidden="true" className="relative col-start-2 mt-3 h-4 text-xs tabular-nums text-slate-600">
          {[...tickIndexes].map((index) => (
            <span key={index} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${xPercent(index)}%` }}>
              {index + 1}日
            </span>
          ))}
        </div>
      </div>
    </>
  )
}
