import { useRef } from 'react'
import { useLocation } from 'react-router'
import ScopeEstimator from '@/sections/ScopeEstimator'
import Deposit, { type DepositHandle } from '@/sections/Deposit'
import About from '@/sections/About'
import Faq from '@/sections/Faq'
import { useReveal } from '@/hooks/useReveal'

/**
 * 首页首屏以下交互与展示区块（按需懒加载拆包，将 Radix Dialog/Accordion、
 * 估算器与定金模块移出主入口 JS，保留首屏 LCP 并确保内部 .reveal 正常观测）。
 */
export default function HomeBelowFold() {
  useReveal()
  const { search } = useLocation()
  const depositRef = useRef<DepositHandle>(null)

  return (
    <>
      <ScopeEstimator
        key={search}
        onApplyEstimate={(estimate) => {
          depositRef.current?.applyEstimate(estimate.depositType, estimate.summaryText)
        }}
      />
      <Deposit ref={depositRef} />
      <About />
      <Faq />
    </>
  )
}
