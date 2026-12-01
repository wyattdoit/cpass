import type { HTMLAttributes } from 'react'
import { cn } from '@/components/ui/cn'

type BadgeVariant = 'neutral' | 'success' | 'warning' | 'error' | 'info'

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant
}

const variants: Record<BadgeVariant, string> = {
  neutral: 'bg-slate-100 text-slate-700',
  success: 'bg-emerald-100 text-emerald-900',
  warning: 'bg-amber-100 text-amber-950',
  error: 'bg-red-100 text-red-900',
  info: 'bg-violet-100 text-violet-900',
}

export function Badge({ variant = 'neutral', className, ...props }: BadgeProps) {
  return <span className={cn('inline-flex min-h-7 items-center rounded-full px-3 py-1 text-xs font-semibold', variants[variant], className)} {...props} />
}
