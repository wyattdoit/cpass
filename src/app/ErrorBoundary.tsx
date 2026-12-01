import { Component } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { ErrorState } from '@/components/ui/Error'

interface ErrorBoundaryProps {
  children: ReactNode
}

interface ErrorBoundaryState {
  hasError: boolean
  retryKey: number
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, retryKey: 0 }

  static getDerivedStateFromError(): Partial<ErrorBoundaryState> {
    return { hasError: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('应用渲染失败', error, info.componentStack)
  }

  private handleRetry = () => {
    this.setState((state) => ({ hasError: false, retryKey: state.retryKey + 1 }))
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="grid min-h-screen place-items-center bg-violet-50/60 p-6">
          <ErrorState
            title="页面暂时无法显示"
            description="发生了意外错误。你的云端配置不会因此被修改，请重试。"
            action={<Button onClick={this.handleRetry}>重新加载</Button>}
          />
        </main>
      )
    }

    return <div key={this.state.retryKey}>{this.props.children}</div>
  }
}
