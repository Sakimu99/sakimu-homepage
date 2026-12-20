import Nav from '@/sections/Nav'
import Hero from '@/sections/Hero'
import Services from '@/sections/Services'
import Process from '@/sections/Process'
import Deposit from '@/sections/Deposit'
import About from '@/sections/About'
import Faq from '@/sections/Faq'
import Footer from '@/sections/Footer'
import BackToTop from '@/components/BackToTop'
import { useReveal } from '@/hooks/useReveal'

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
        <Deposit />
        <About />
        <Faq />
      </main>
      <Footer />
      <BackToTop />
    </div>
  )
}
