import { useRef } from 'react'
import Nav from '@/sections/Nav'
import Hero from '@/sections/Hero'
import Services from '@/sections/Services'
import Process from '@/sections/Process'
import ScopeEstimator from '@/sections/ScopeEstimator'
import Deposit, { type DepositHandle } from '@/sections/Deposit'
import About from '@/sections/About'
import Faq from '@/sections/Faq'
import Footer from '@/sections/Footer'
import BackToTop from '@/components/BackToTop'
import { useReveal } from '@/hooks/useReveal'

export default function Home() {
  useReveal()
  const depositRef = useRef<DepositHandle>(null)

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
        <ScopeEstimator
          onApplyEstimate={(estimate) => {
            depositRef.current?.applyEstimate(estimate.depositType, estimate.summaryText)
          }}
        />
        <Deposit ref={depositRef} />
        <About />
        <Faq />
      </main>
      <Footer />
      <BackToTop />
    </div>
  )
}
