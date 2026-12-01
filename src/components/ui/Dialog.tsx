import { useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/components/ui/cn'

interface DialogProps {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  variant?: 'modal' | 'drawer'
}

const focusableSelector = 'button:not([disabled]), a[href]:not([aria-disabled="true"]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function getVisibleFocusable(panel: HTMLDivElement) {
  return Array.from(panel.querySelectorAll<HTMLElement>(focusableSelector)).filter((element) => {
    if (element.tabIndex < 0) return false

    let current: HTMLElement | null = element

    while (current && current !== panel.parentElement) {
      const style = window.getComputedStyle(current)
      if (
        current.hidden
        || current.getAttribute('aria-hidden') === 'true'
        || current.hasAttribute('inert')
        || style.display === 'none'
        || style.visibility === 'hidden'
      ) {
        return false
      }
      current = current.parentElement
    }

    return true
  })
}

export function Dialog({ open, onClose, title, children, variant = 'modal' }: DialogProps) {
  const titleId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return

    const panel = panelRef.current
    const overlay = panel?.parentElement
    if (!panel || !overlay) return

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousOverflow = document.body.style.overflow
    const background = Array.from(document.body.children).filter(
      (element): element is HTMLElement => element instanceof HTMLElement && element !== overlay,
    )
    const backgroundState = background.map((element) => ({
      element,
      inert: element.hasAttribute('inert'),
      ariaHidden: element.getAttribute('aria-hidden'),
    }))

    document.body.style.overflow = 'hidden'
    for (const element of background) {
      element.inert = true
      element.setAttribute('inert', '')
      element.setAttribute('aria-hidden', 'true')
    }
    closeRef.current?.focus()

    const handleFocusIn = (event: FocusEvent) => {
      if (event.target instanceof Node && !panel.contains(event.target)) {
        const focusTarget = getVisibleFocusable(panel)[0] ?? panel
        focusTarget.focus()
      }
    }
    document.addEventListener('focusin', handleFocusIn)

    return () => {
      document.removeEventListener('focusin', handleFocusIn)
      document.body.style.overflow = previousOverflow
      for (const { element, inert, ariaHidden } of backgroundState) {
        element.inert = inert
        if (!inert) element.removeAttribute('inert')
        if (ariaHidden === null) element.removeAttribute('aria-hidden')
        else element.setAttribute('aria-hidden', ariaHidden)
      }
      previousFocus?.focus()
    }
  }, [open])

  if (!open) return null

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
      return
    }

    if (event.key !== 'Tab' || !panelRef.current) return
    const panel = panelRef.current
    const focusable = getVisibleFocusable(panel)
    const first = focusable[0]
    const last = focusable.at(-1)

    if (!first || !last) {
      event.preventDefault()
      panel.focus()
      return
    }

    if (event.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement))) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && (document.activeElement === last || !panel.contains(document.activeElement))) {
      event.preventDefault()
      first.focus()
    }
  }

  return createPortal(
    <div
      className={cn(
        'fixed inset-0 z-50 flex bg-slate-950/45',
        variant === 'drawer' ? 'justify-end p-0' : 'items-center justify-center p-4',
      )}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      onKeyDown={handleKeyDown}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(
          'flex max-h-full flex-col overflow-y-auto bg-white shadow-2xl',
          variant === 'drawer' ? 'h-full w-full max-w-sm rounded-l-2xl p-6' : 'w-full max-w-lg rounded-2xl p-6',
        )}
      >
        <div className="mb-5 flex items-center justify-between gap-4">
          <h2 id={titleId} className="text-xl font-bold text-violet-950">{title}</h2>
          <button
            ref={closeRef}
            type="button"
            aria-label={variant === 'drawer' ? '关闭抽屉' : '关闭对话框'}
            onClick={onClose}
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl text-2xl text-slate-600 transition-colors hover:bg-violet-100 hover:text-violet-950"
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>
        <div className="text-slate-700">{children}</div>
      </div>
    </div>,
    document.body,
  )
}
