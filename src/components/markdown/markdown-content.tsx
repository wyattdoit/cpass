import { lazy, memo, Suspense } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

const remarkPlugins = [remarkGfm]
const MathMarkdown = lazy(() => import('./markdown-renderer.tsx'))

function hasMathDelimiters(source: string): boolean {
  if (!source.includes('$')) return false
  let count = 0
  for (const [token] of source.matchAll(/\\[\s\S]|\$/g)) {
    if (token === '$' && ++count === 2) return true
  }
  return false
}

export const MarkdownContent = memo(function MarkdownContent({ children, className = '' }: { children: string; className?: string }) {
  return (
    <div className={`prose prose-slate max-w-none break-words ${className}`}>
      {hasMathDelimiters(children) ? (
        <Suspense fallback={<span className="whitespace-pre-wrap">{children}</span>}>
          <MathMarkdown>{children}</MathMarkdown>
        </Suspense>
      ) : (
        <ReactMarkdown remarkPlugins={remarkPlugins} skipHtml>{children}</ReactMarkdown>
      )}
    </div>
  )
})
