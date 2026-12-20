import type { ReactNode } from 'react'
import Nav from '@/sections/Nav'
import Footer from '@/sections/Footer'
import BackToTop from '@/components/BackToTop'
import { useReveal } from '@/hooks/useReveal'

/** 二级页面统一外壳：跳过导航 + 顶部导航 + 主内容 + 页脚 */
export default function PageShell({ children }: { children: ReactNode }) {
  useReveal()

  return (
    <div className="min-h-screen bg-[#fff7fa]">
      <a href="#main-content" className="skip-link">
        跳到主要内容
      </a>
      <Nav />
      <main id="main-content">{children}</main>
      <Footer />
      <BackToTop />
    </div>
  )
}
