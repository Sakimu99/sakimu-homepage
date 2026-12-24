import { Suspense, lazy } from 'react'
import Nav from '@/sections/Nav'
import Hero from '@/sections/Hero'
import Services from '@/sections/Services'
import Process from '@/sections/Process'
import Footer from '@/sections/Footer'
import BackToTop from '@/components/BackToTop'
import { useReveal } from '@/hooks/useReveal'

const HomeBelowFold = lazy(() => import('@/sections/HomeBelowFold'))

function BelowFoldFallback() {
  return (
    <div
      aria-hidden="true"
      className="min-h-[1200px] bg-[#faf7fc]"
    />
  )
}

export default function Home() {
  useReveal()

  return (
    <div className="min-h-screen">
      <a href="#main-content" className="skip-link">
        跳到主要内容
      </a>
      <Nav />
      <main id="main-content">
        <Hero />
        <Services />
        <Process />
        <Suspense fallback={<BelowFoldFallback />}>
          <HomeBelowFold />
        </Suspense>
      </main>
      <Footer />
      <BackToTop />
    </div>
  )
}
