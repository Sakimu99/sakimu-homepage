import { useMemo, useState } from 'react'
import { RotateCcw, Search } from 'lucide-react'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { FAQS } from '@/data/home'

const MAX_FAQ_QUERY_CHARS = 80

export default function Faq() {
  const [query, setQuery] = useState('')

  const filteredFaqs = useMemo(() => {
    const trimmed = query.trim().slice(0, MAX_FAQ_QUERY_CHARS).toLowerCase()
    if (!trimmed) {
      return FAQS.map((item, idx) => ({ ...item, idx }))
    }
    const tokens = trimmed.split(/\s+/).filter(Boolean)
    return FAQS.map((item, idx) => ({ ...item, idx })).filter((item) => {
      const haystack = `${item.q} ${item.a}`.toLowerCase()
      return tokens.every((tok) => haystack.includes(tok))
    })
  }, [query])

  const hasQuery = query.trim().length > 0

  return (
    <section id="faq" className="relative bg-gradient-to-b from-white to-[#fff7fa] py-24">
      <div className="mx-auto max-w-3xl px-4">
        <div className="reveal text-center">
          <span className="text-xs font-bold tracking-[0.3em] text-[#f27dab]">FAQ</span>
          <h2 className="mt-3 text-3xl font-black text-[#2e3060] sm:text-4xl">
            你可能想<span className="text-gradient">问</span>
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-sm leading-relaxed text-[#8b8fd0] md:text-base">
            合作前最常被问到的几个问题，先替你回答了。
          </p>
        </div>

        <div className="reveal mt-8">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-0 flex-1">
              <label htmlFor="faq-search" className="sr-only">
                检索常见问题（如：收费、源码、NDA、质保）
              </label>
              <Search
                className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#b8bad8]"
                aria-hidden="true"
              />
              <input
                id="faq-search"
                type="search"
                maxLength={MAX_FAQ_QUERY_CHARS}
                autoComplete="off"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="检索常见问题（如：收费、源码、NDA、质保）"
                className="w-full rounded-2xl border border-pink-100 bg-white py-2.5 pl-10 pr-4 text-sm text-[#2e3060] shadow-sm outline-none placeholder:text-[#b8bad8] focus:border-[#f27dab] focus:ring-4 focus:ring-pink-100"
              />
            </div>
            {hasQuery && (
              <button
                type="button"
                data-faq-clear
                onClick={() => setQuery('')}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-2xl border border-pink-100 bg-white px-3.5 py-2.5 text-xs font-semibold text-[#6b6e9e] shadow-sm transition-colors hover:border-[#f27dab] hover:text-[#e2548f]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                清空
              </button>
            )}
          </div>
          <p
            role="status"
            aria-live="polite"
            data-faq-status
            className="mt-2.5 text-right text-xs font-semibold text-[#8b8fd0]"
          >
            {hasQuery
              ? `命中 ${filteredFaqs.length} / ${FAQS.length} 个常见问题`
              : `共 ${FAQS.length} 个常见问题`}
          </p>
        </div>

        <div className="reveal mt-6">
          {filteredFaqs.length === 0 ? (
            <div
              data-faq-empty
              className="rounded-3xl border border-pink-100 bg-white px-6 py-10 text-center shadow-sm"
            >
              <p className="text-sm font-semibold text-[#6b6e9e]">
                没有找到包含该关键词的常见问题，可清空关键词或直接联系我们咨询。
              </p>
              <button
                type="button"
                data-faq-reset
                onClick={() => setQuery('')}
                className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#f27dab] to-[#8b5fbf] px-5 py-2 text-xs font-bold text-white shadow-sm transition-opacity hover:opacity-90"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                重置筛选
              </button>
            </div>
          ) : (
            <Accordion type="single" collapsible className="space-y-4">
              {filteredFaqs.map((f) => (
                <AccordionItem
                  key={f.idx}
                  value={`item-${f.idx}`}
                  data-faq-item={f.idx}
                  className="rounded-3xl border border-pink-100 bg-white px-6 shadow-sm transition-shadow data-[state=open]:shadow-lg data-[state=open]:shadow-pink-100"
                >
                  <AccordionTrigger className="py-5 text-left text-sm font-bold text-[#2e3060] hover:no-underline md:text-base">
                    <span className="flex items-center gap-3">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-pink-50 text-xs font-black text-[#e2548f]">
                        {f.idx + 1}
                      </span>
                      {f.q}
                    </span>
                  </AccordionTrigger>
                  <AccordionContent className="pb-5 pl-10 text-sm leading-relaxed text-[#6b6e9e]">
                    {f.a}
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          )}
        </div>
      </div>
    </section>
  )
}
