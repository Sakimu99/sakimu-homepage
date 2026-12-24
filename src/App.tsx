import { Suspense, lazy, useEffect } from 'react'
import { Routes, Route, useLocation } from 'react-router'
import Home from './pages/Home'
import RouteErrorBoundary from './components/RouteErrorBoundary'

// 首页保持同步加载以保证首屏 LCP；其余次级页面与管理后台按路由懒加载，减小首屏 JS 体积
const DepositResult = lazy(() => import('./pages/DepositResult'))
const Admin = lazy(() => import('./pages/Admin'))
const Contact = lazy(() => import('./pages/Contact'))
const Services = lazy(() => import('./pages/Services'))
const Cases = lazy(() => import('./pages/Cases'))
const Legal = lazy(() => import('./pages/Legal'))
const Pay = lazy(() => import('./pages/Pay'))

function RouteFallback() {
  return (
    <div
      className="flex min-h-screen items-center justify-center bg-[#fffafc] text-sm text-[#8b8fd0]"
      role="status"
      aria-live="polite"
    >
      页面加载中…
    </div>
  )
}

/** 路由切换时把带 hash 的跳转（如 /#deposit）真正滚动到目标区块（兼容首屏外懒加载区块） */
function HashScroll() {
  const { hash, pathname } = useLocation()

  useEffect(() => {
    if (!hash) return
    const id = hash.replace('#', '')
    let attempts = 0
    let timer: number | undefined
    const tryScroll = () => {
      const target = document.getElementById(id)
      if (target) {
        const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        target.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'start' })
        return
      }
      attempts += 1
      if (attempts < 12) {
        timer = window.setTimeout(tryScroll, 60)
      }
    }
    timer = window.setTimeout(tryScroll, 60)
    return () => {
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [hash, pathname])

  return null
}

export default function App() {
  const { pathname } = useLocation()

  return (
    <>
      <HashScroll />
      <RouteErrorBoundary resetKey={pathname}>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/contact" element={<Contact />} />
            <Route path="/services" element={<Services />} />
            <Route path="/cases" element={<Cases />} />
            <Route path="/legal/:kind" element={<Legal />} />
            <Route path="/pay" element={<Pay />} />
            <Route path="/deposit/result" element={<DepositResult />} />
            <Route path="/deposit/admin" element={<Admin />} />
            <Route path="*" element={<Home />} />
          </Routes>
        </Suspense>
      </RouteErrorBoundary>
    </>
  )
}
