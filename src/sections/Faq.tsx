import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { FAQS } from '@/data/home'

export default function Faq() {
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

        <div className="reveal mt-12">
          <Accordion type="single" collapsible className="space-y-4">
            {FAQS.map((f, i) => (
              <AccordionItem
                key={i}
                value={`item-${i}`}
                className="rounded-3xl border border-pink-100 bg-white px-6 shadow-sm transition-shadow data-[state=open]:shadow-lg data-[state=open]:shadow-pink-100"
              >
                <AccordionTrigger className="py-5 text-left text-sm font-bold text-[#2e3060] hover:no-underline md:text-base">
                  <span className="flex items-center gap-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-pink-50 text-xs font-black text-[#e2548f]">
                      {i + 1}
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
        </div>
      </div>
    </section>
  )
}
