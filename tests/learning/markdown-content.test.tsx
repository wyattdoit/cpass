import { render, screen } from '@testing-library/react'

import { MarkdownContent } from '@/components/markdown/markdown-content.tsx'

type ReactMarkdownProps = {
  children: string
  remarkPlugins?: unknown[]
  rehypePlugins?: unknown[]
  skipHtml?: boolean
}

const { reactMarkdownMock, mathMarkdownMock } = vi.hoisted(() => ({
  reactMarkdownMock: vi.fn(),
  mathMarkdownMock: vi.fn(),
}))

vi.mock('react-markdown', () => ({
  default: (props: ReactMarkdownProps) => {
    reactMarkdownMock(props)
    return <div data-testid="markdown">{props.children}</div>
  },
}))

vi.mock('@/components/markdown/markdown-renderer.tsx', () => ({
  default: (props: ReactMarkdownProps) => {
    mathMarkdownMock(props)
    return <div data-testid="math-markdown">{props.children}</div>
  },
}))

describe('MarkdownContent', () => {
  beforeEach(() => {
    reactMarkdownMock.mockClear()
    mathMarkdownMock.mockClear()
  })

  it('相同属性时不重复渲染 Markdown', () => {
    const { rerender } = render(<MarkdownContent className="mt-4">**内容**</MarkdownContent>)

    rerender(<MarkdownContent className="mt-4">**内容**</MarkdownContent>)

    expect(screen.getByTestId('markdown')).toHaveTextContent('**内容**')
    expect(reactMarkdownMock).toHaveBeenCalledTimes(1)
    expect(mathMarkdownMock).not.toHaveBeenCalled()
  })

  it('普通内容变化时更新并复用轻量插件配置', () => {
    const { rerender } = render(<MarkdownContent>原始内容</MarkdownContent>)
    const firstProps = reactMarkdownMock.mock.calls[0]?.[0] as ReactMarkdownProps

    rerender(<MarkdownContent>更新内容</MarkdownContent>)

    const secondProps = reactMarkdownMock.mock.calls[1]?.[0] as ReactMarkdownProps
    expect(screen.getByTestId('markdown')).toHaveTextContent('更新内容')
    expect(reactMarkdownMock).toHaveBeenCalledTimes(2)
    expect(firstProps.remarkPlugins).toHaveLength(1)
    expect(secondProps.remarkPlugins).toBe(firstProps.remarkPlugins)
    expect(secondProps.rehypePlugins).toBe(firstProps.rehypePlugins)
    expect(secondProps.skipHtml).toBe(true)
    expect(mathMarkdownMock).not.toHaveBeenCalled()
  })

  it.each([
    ['普通文本', '普通 **文本**'],
    ['单个货币金额', '价格是 $100'],
    ['转义美元', String.raw`价格 \$100 与 \$200`],
  ])('%s不加载数学组件', (_, source) => {
    render(<MarkdownContent>{source}</MarkdownContent>)

    expect(screen.getByTestId('markdown')).toHaveTextContent(source)
    expect(reactMarkdownMock).toHaveBeenCalledTimes(1)
    expect(mathMarkdownMock).not.toHaveBeenCalled()
    const props = reactMarkdownMock.mock.calls[0]?.[0] as ReactMarkdownProps
    expect(props.remarkPlugins).toHaveLength(1)
  })

  it('行内公式加载数学组件，加载期间显示原始文本', async () => {
    const source = '行内公式 $x + 1$ 结束'
    render(<MarkdownContent>{source}</MarkdownContent>)

    expect(screen.getByText(source)).toBeVisible()
    expect(await screen.findByTestId('math-markdown')).toHaveTextContent(source)
    expect(mathMarkdownMock).toHaveBeenCalledTimes(1)
    expect(reactMarkdownMock).not.toHaveBeenCalled()
  })

  it('块级公式加载数学组件', async () => {
    const source = '$$\nx^2 + y^2 = z^2\n$$'
    render(<MarkdownContent>{source}</MarkdownContent>)

    expect((await screen.findByTestId('math-markdown')).textContent).toBe(source)
    expect(mathMarkdownMock).toHaveBeenCalledTimes(1)
    expect(reactMarkdownMock).not.toHaveBeenCalled()
  })

  it('普通文本与公式相互切换时使用对应渲染器', async () => {
    const { rerender } = render(<MarkdownContent>普通内容</MarkdownContent>)
    expect(reactMarkdownMock).toHaveBeenCalledTimes(1)

    rerender(<MarkdownContent>行内公式 $x$</MarkdownContent>)
    expect(await screen.findByTestId('math-markdown')).toHaveTextContent('行内公式 $x$')
    expect(mathMarkdownMock).toHaveBeenCalledTimes(1)

    rerender(<MarkdownContent>行内公式 $y$</MarkdownContent>)
    expect(await screen.findByTestId('math-markdown')).toHaveTextContent('行内公式 $y$')
    expect(mathMarkdownMock).toHaveBeenCalledTimes(2)

    rerender(<MarkdownContent>回到普通内容</MarkdownContent>)
    expect(screen.getByTestId('markdown')).toHaveTextContent('回到普通内容')
    expect(reactMarkdownMock).toHaveBeenCalledTimes(2)
    expect(mathMarkdownMock).toHaveBeenCalledTimes(2)
  })
})
