import ReactMarkdown from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import 'katex/dist/katex.min.css'

export function MarkdownContent({ children, className = '' }: { children: string; className?: string }) {
  return (
    <div className={`prose prose-slate max-w-none break-words ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]} skipHtml>
        {children}
      </ReactMarkdown>
    </div>
  )
}
