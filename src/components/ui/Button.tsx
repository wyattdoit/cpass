import { cloneElement, isValidElement } from 'react'
import type { ButtonHTMLAttributes, MouseEvent as ReactMouseEvent, ReactElement, ReactNode } from 'react'
import { cn } from '@/components/ui/cn'

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'

type ButtonBaseProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  variant?: ButtonVariant
}

type ButtonProps = ButtonBaseProps & (
  | { asChild: true; children: ReactElement }
  | { asChild?: false; children: ReactNode }
)

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-violet-700 text-white shadow-sm hover:bg-violet-800 active:bg-violet-900',
  secondary: 'border border-violet-200 bg-white text-violet-900 hover:bg-violet-50',
  ghost: 'text-violet-900 hover:bg-violet-100',
  danger: 'bg-red-700 text-white hover:bg-red-800',
}

export function Button({ variant = 'primary', asChild = false, disabled = false, className, children, type = 'button', ...props }: ButtonProps) {
  const classes = cn(
    'inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-center text-sm font-semibold transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
    variants[variant],
    className,
  )

  if (asChild) {
    if (!isValidElement<{ className?: string }>(children)) {
      throw new Error('Button asChild 需要一个有效的 React 元素')
    }

    const childProps = disabled
      ? {
          ...props,
          'aria-disabled': true,
          tabIndex: -1,
          onClick: (event: ReactMouseEvent<HTMLElement>) => {
            event.preventDefault()
            event.stopPropagation()
          },
        }
      : props

    return cloneElement(children, { ...childProps, className: cn(classes, children.props.className) })
  }

  return <button type={type} disabled={disabled} className={classes} {...props}>{children}</button>
}
