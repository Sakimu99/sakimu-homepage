import { useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { ArrowDownRight, Calculator, Check, Clock, FileText, Mail, RotateCcw, Sparkles, Wallet } from 'lucide-react'
import {
  ESTIMATOR_MODULES,
  ESTIMATOR_PROJECT_TYPES,
  ESTIMATOR_URGENCIES,
  buildMilestoneSchedule,
  calculateProjectEstimate,
  parseEstimatorDeepLink,
  type ProjectEstimateResult,
} from '../../shared/estimator.js'
import {
  BRIEF_BUDGETS,
  BRIEF_SCALES,
  BRIEF_TIMELINES,
  buildBriefDeepLink,
} from '../../shared/brief.js'

const CONTACT_EMAIL = 'Sakimu99@qq.com'

interface ScopeEstimatorProps {
  onApplyEstimate?: (estimate: ProjectEstimateResult) => void
}

export default function ScopeEstimator({ onApplyEstimate }: ScopeEstimatorProps) {
  const { search } = useLocation()
  const initialPreset = useMemo(() => parseEstimatorDeepLink(search), [search])

  const [projectTypeId, setProjectTypeId] = useState<string>(initialPreset.projectTypeId)
  const [moduleIds, setModuleIds] = useState<string[]>(initialPreset.moduleIds)
  const [urgencyId, setUrgencyId] = useState<string>(initialPreset.urgencyId)
  const [appliedHint, setAppliedHint] = useState(
    initialPreset.hasPreset ? '已载入来自服务页的推荐方案，可继续微调或点击「带入咨询表单」' : '',
  )

  const estimate = useMemo(
    () => calculateProjectEstimate({ projectTypeId, moduleIds, urgencyId }),
    [projectTypeId, moduleIds, urgencyId],
  )

  const milestones = useMemo(
    () =>
      buildMilestoneSchedule(
        estimate.minBudget * 100,
        estimate.maxBudget * 100,
        estimate.minDays,
        estimate.maxDays,
      ),
    [estimate.minBudget, estimate.maxBudget, estimate.minDays, estimate.maxDays],
  )

  const briefHref = useMemo(() => {
    const scale =
      estimate.moduleIds.length >= 3
        ? BRIEF_SCALES[2]
        : estimate.moduleIds.length === 0
          ? BRIEF_SCALES[0]
          : BRIEF_SCALES[1]
    const timeline =
      estimate.urgencyId === 'fast'
        ? BRIEF_TIMELINES[0]
        : estimate.urgencyId === 'flexible'
          ? BRIEF_TIMELINES[2]
          : BRIEF_TIMELINES[1]
    const budget =
      estimate.maxBudget <= 10000
        ? BRIEF_BUDGETS[0]
        : estimate.minBudget >= 30000
          ? BRIEF_BUDGETS[2]
          : BRIEF_BUDGETS[1]
    return buildBriefDeepLink({
      projectType: estimate.depositType,
      scale,
      timeline,
      budget,
      goal: estimate.summaryText,
      reference: '首页估算器',
    })
  }, [estimate])

  function toggleModule(id: string) {
    setAppliedHint('')
    setModuleIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  function handleReset() {
    setProjectTypeId(ESTIMATOR_PROJECT_TYPES[0].id)
    setModuleIds([])
    setUrgencyId('standard')
    setAppliedHint('')
  }

  function handleApply() {
    onApplyEstimate?.(estimate)
    setAppliedHint('已带入下方定金咨询表单，你可以直接补充称呼与联系方式')
  }

  const mailtoHref = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`项目估算咨询 · ${estimate.projectTypeLabel}`)}&body=${encodeURIComponent(`${estimate.summaryText}\n\n补充需求说明：`)}`

  return (
    <section id="estimator" aria-labelledby="estimator-heading" className="relative overflow-hidden bg-[#faf7fc] py-20">
      <div className="bg-grid-sakura absolute inset-0 opacity-35" />

      <div className="relative mx-auto max-w-6xl px-4">
        <div className="reveal text-center">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold tracking-[0.3em] text-[#f27dab]">
            <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
            ESTIMATOR
          </span>
          <h2 id="estimator-heading" className="mt-3 text-3xl font-black leading-tight text-[#2e3060] sm:text-4xl">
            30 秒估算 <span className="text-gradient">项目工期与预算</span>
          </h2>
          <p className="mx-auto mt-3 max-w-2xl text-sm leading-relaxed text-[#6b6e9e]">
            选好项目类型、附加模块与交付节奏，立刻获得参考排期与报价区间；满意的话可一键带入下方定金咨询表单。
          </p>
        </div>

        <div className="mt-10 grid items-start gap-6 lg:grid-cols-[1.25fr_0.75fr]">
          {/* 左侧：三步选择器 */}
          <div className="space-y-6 rounded-[2rem] border border-pink-100 bg-white p-6 shadow-sm sm:p-8">
            {/* 1. 项目类型 */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-black text-[#2e3060]">1. 选择项目类型</h3>
                <span className="text-xs text-[#8b8fd0]">单选</span>
              </div>
              <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                {ESTIMATOR_PROJECT_TYPES.map((item) => {
                  const active = item.id === projectTypeId
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-estimator-type={item.id}
                      aria-pressed={active}
                      onClick={() => {
                        setProjectTypeId(item.id)
                        setAppliedHint('')
                      }}
                      className={`flex flex-col items-start rounded-2xl border px-4 py-3 text-left transition-all ${
                        active
                          ? 'border-[#f27dab] bg-pink-50/70 shadow-sm ring-2 ring-pink-100'
                          : 'border-pink-100 bg-[#fffafc] hover:border-[#f2c4d8]'
                      }`}
                    >
                      <span className="flex w-full items-center justify-between gap-2 text-sm font-bold text-[#2e3060]">
                        <span>{item.label}</span>
                        {active && <Check className="h-4 w-4 shrink-0 text-[#e2548f]" aria-hidden="true" />}
                      </span>
                      <span className="mt-1 text-xs leading-relaxed text-[#6b6e9e]">{item.desc}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* 2. 附加能力模块 */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-black text-[#2e3060]">2. 勾选附加能力模块</h3>
                <span className="text-xs text-[#8b8fd0]">可多选（已选 {moduleIds.length} 项）</span>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {ESTIMATOR_MODULES.map((mod) => {
                  const active = moduleIds.includes(mod.id)
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      data-estimator-module={mod.id}
                      aria-pressed={active}
                      onClick={() => toggleModule(mod.id)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-semibold transition-all ${
                        active
                          ? 'border-[#8b5fbf] bg-gradient-to-r from-[#f27dab] to-[#8b5fbf] text-white shadow-sm'
                          : 'border-pink-100 bg-white text-[#4b4e9b] hover:border-[#f27dab]'
                      }`}
                    >
                      {active && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                      <span>{mod.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* 3. 紧急度 */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-black text-[#2e3060]">3. 期望交付节奏</h3>
                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#8b8fd0] transition-colors hover:text-[#e2548f]"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  重置选项
                </button>
              </div>
              <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
                {ESTIMATOR_URGENCIES.map((item) => {
                  const active = item.id === urgencyId
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-estimator-urgency={item.id}
                      aria-pressed={active}
                      onClick={() => {
                        setUrgencyId(item.id)
                        setAppliedHint('')
                      }}
                      className={`rounded-2xl border px-3.5 py-3 text-left transition-all ${
                        active
                          ? 'border-[#8b5fbf] bg-purple-50/70 ring-2 ring-purple-100'
                          : 'border-pink-100 bg-[#fffafc] hover:border-[#d8c4f2]'
                      }`}
                    >
                      <div className="text-sm font-bold text-[#2e3060]">{item.label}</div>
                      <div className="mt-0.5 text-[11px] leading-relaxed text-[#6b6e9e]">{item.hint}</div>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* 右侧：实时估算结果卡片 */}
          <div className="rounded-[2rem] border border-pink-100 bg-white p-6 shadow-xl shadow-pink-100/50 sm:p-7">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold tracking-widest text-[#e2548f]">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                参考估算结果
              </span>
              <span className="rounded-full bg-pink-50 px-2.5 py-1 text-[11px] font-bold text-[#e2548f]">
                实时本地计算
              </span>
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-1" aria-live="polite">
              <div className="rounded-2xl bg-[#fff7fa] p-4">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#8b8fd0]">
                  <Clock className="h-3.5 w-3.5 text-[#f27dab]" aria-hidden="true" />
                  参考工期区间
                </div>
                <div data-estimator-days className="mt-1.5 text-2xl font-black text-[#2e3060]">
                  {estimate.daysRangeText}
                </div>
              </div>

              <div className="rounded-2xl bg-[#f7f4fb] p-4">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#8b8fd0]">
                  <Wallet className="h-3.5 w-3.5 text-[#8b5fbf]" aria-hidden="true" />
                  参考报价区间（CNY）
                </div>
                <div data-estimator-budget className="mt-1.5 text-2xl font-black text-[#e2548f]">
                  {estimate.budgetRangeText}
                </div>
              </div>
            </div>

            <div className="mt-4 rounded-2xl border border-pink-100 bg-[#fffafc] p-3.5" data-estimator-milestones>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-[#2e3060]">分阶段里程碑参考（20% / 50% / 30%）</span>
                <span className="text-[10px] font-semibold text-[#8b8fd0]">按验收节点结算</span>
              </div>
              <ol className="mt-2.5 grid gap-2 sm:grid-cols-3 lg:grid-cols-1">
                {milestones.stages.map((stage, idx) => (
                  <li
                    key={stage.id}
                    data-milestone-stage={stage.id}
                    className="min-w-0 rounded-xl border border-pink-100/80 bg-white px-3 py-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-[#2e3060]">
                        {idx + 1}. {stage.label} ({stage.ratioPct}%)
                      </span>
                      <span className="shrink-0 font-mono text-[11px] font-bold text-[#e2548f]">
                        {stage.rangeText}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-[#8b8fd0]">
                      <span className="truncate">{stage.note}</span>
                      <span className="shrink-0">{stage.daysHint}</span>
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            <div className="mt-4 rounded-2xl border border-dashed border-pink-200 bg-[#fffafc] px-4 py-3">
              <div className="text-[11px] font-bold text-[#8b8fd0]">带入咨询表单的方案摘要</div>
              <p data-estimator-summary className="mt-1 break-words text-xs leading-relaxed text-[#4b4e9b]">
                {estimate.summaryText}
              </p>
            </div>

            <div className="mt-5 space-y-2.5">
              <button
                type="button"
                data-estimator-apply
                onClick={handleApply}
                className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#f27dab] to-[#8b5fbf] px-5 py-3.5 text-sm font-bold text-white shadow-md shadow-pink-200 transition-opacity hover:opacity-95"
              >
                <ArrowDownRight className="h-4 w-4" aria-hidden="true" />
                带入咨询表单
              </button>

              <Link
                to={briefHref}
                data-estimator-to-brief
                className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-purple-200 bg-purple-50/60 px-5 py-3 text-xs font-bold text-[#6f48a3] transition-colors hover:border-[#8b5fbf] hover:bg-purple-50"
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                带估算生成需求简报
              </Link>

              <a
                href={mailtoHref}
                className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-[#f2c4d8] bg-white px-5 py-3 text-xs font-bold text-[#e2548f] transition-colors hover:bg-pink-50"
              >
                <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                用该估算发邮件咨询
              </a>
            </div>

            {appliedHint && (
              <div
                role="status"
                aria-live="polite"
                className="mt-3 rounded-2xl bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-700"
              >
                {appliedHint}
              </div>
            )}

            <p className="mt-4 text-[11px] leading-relaxed text-[#8b8fd0]">
              以上区间基于常见交付范围自动测算，实际价格与工期以一对一需求确认后的明细报价单为准。
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}
