import type { HTMLAttributes } from 'react'
import { cn } from '@/components/ui/cn'

type BadgeVariant = 'neutral' | 'success' | 'warning' | 'error' | 'info'

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant
}

const variants: Record<BadgeVariant, string> = {
  neutral: 'border-white/70 bg-slate-100/80 text-slate-700',
  success: 'border-emerald-200/70 bg-emerald-100/80 text-emerald-900',
  warning: 'border-amber-200/70 bg-amber-100/80 text-amber-950',
  error: 'border-red-200/70 bg-red-100/80 text-red-900',
  info: 'border-violet-200/70 bg-violet-100/80 text-violet-900',
}

export function Badge({ variant = 'neutral', className, ...props }: BadgeProps) {
  return <span className={cn('inline-flex min-h-7 items-center rounded-full border px-3 py-1 text-xs font-semibold shadow-sm shadow-white/40', variants[variant], className)} {...props} />
}
