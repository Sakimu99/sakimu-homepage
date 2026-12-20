import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, Home, RotateCcw } from 'lucide-react'

type Props = {
  resetKey: string
  children: ReactNode
}

type State = {
  hasError: boolean
}

/** 捕获懒加载分块失败或子路由渲染异常，避免整站白屏，切路由时自动复位 */
export default class RouteErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false }

  static getDerivedStateFromError(): State {
    return { hasError: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (import.meta.env.DEV) {
      console.error('[RouteErrorBoundary]', error, info.componentStack)
    }
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false })
    }
  }

  render() {
    if (!this.state.hasError) return this.props.children

    return (
      <main
        id="main-content"
        role="alert"
        className="flex min-h-screen items-center justify-center bg-[#fffafc] px-4 py-16"
      >
        <div className="w-full max-w-md rounded-[2rem] border border-pink-100 bg-white p-8 text-center shadow-xl shadow-pink-100/60">
          <div className="mx-auto inline-flex rounded-3xl bg-amber-50 p-4 text-amber-500 ring-8 ring-amber-100">
            <AlertTriangle className="h-9 w-9" aria-hidden="true" />
          </div>
          <h1 className="mt-5 text-xl font-black text-[#2e3060]">页面加载遇到一点问题</h1>
          <p className="mt-2 text-sm leading-relaxed text-[#8b8fd0]">
            可能是网络波动或站点刚完成更新。请刷新页面重试，或先回到首页。
          </p>
          <div className="mt-7 flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#f27dab] to-[#8b5fbf] px-5 py-3 text-sm font-bold text-white shadow-md shadow-pink-200 transition-transform hover:scale-[1.02]"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              刷新页面
            </button>
            <a
              href="/"
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl border-2 border-[#e8dff0] bg-white px-5 py-3 text-sm font-bold text-[#4b4e9b] transition-colors hover:border-[#f27dab] hover:text-[#e2548f]"
            >
              <Home className="h-4 w-4" aria-hidden="true" />
              返回首页
            </a>
          </div>
        </div>
      </main>
    )
  }
}
