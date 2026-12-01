import { cn } from '@/components/ui/cn'

interface ProgressProps {
  value: number
  label: string
  max?: number
  className?: string
}

export function Progress({ value, label, max = 100, className }: ProgressProps) {
  const safeMax = Math.max(max, 1)
  const safeValue = Math.min(Math.max(value, 0), safeMax)
  const percentage = (safeValue / safeMax) * 100

  return (
    <div className={cn('grid gap-2', className)}>
      <div className="flex items-center justify-between gap-4 text-sm">
        <span className="font-medium text-slate-700">{label}</span>
        <span className="text-slate-600">{Math.round(percentage)}%</span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={safeMax}
        aria-valuenow={safeValue}
        className="h-2.5 overflow-hidden rounded-full bg-violet-100"
      >
        <div className="h-full rounded-full bg-violet-700 transition-[width] duration-200 motion-reduce:transition-none" style={{ width: `${percentage}%` }} />
      </div>
    </div>
  )
}
