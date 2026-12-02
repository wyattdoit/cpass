import { useId } from 'react'
import type { InputHTMLAttributes } from 'react'
import { cn } from '@/components/ui/cn'

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  id: string
  label: string
  error?: string
  hint?: string
}

export function Input({ id, label, error, hint, className, ...props }: InputProps) {
  const generatedId = useId()
  const descriptionId = `${id}-${generatedId}-description`
  const description = error ?? hint

  return (
    <div className="grid gap-2">
      <label htmlFor={id} className="text-sm font-semibold text-slate-800">{label}</label>
      <input
        id={id}
        className={cn(
          'glass-input min-h-11 w-full rounded-xl border px-3.5 py-2.5 text-base text-slate-950 placeholder:text-slate-500',
          error ? 'border-red-600' : 'border-slate-300 hover:border-violet-400',
          className,
        )}
        aria-invalid={error ? true : undefined}
        {...(description ? { 'aria-describedby': descriptionId } : {})}
        {...props}
      />
      {description && (
        <p id={descriptionId} role={error ? 'alert' : undefined} className={cn('text-sm', error ? 'text-red-700' : 'text-slate-600')}>
          {description}
        </p>
      )}
    </div>
  )
}
