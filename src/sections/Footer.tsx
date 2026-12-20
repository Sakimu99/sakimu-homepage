import { Link, useLocation } from 'react-router'
import { Flower2, Mail } from 'lucide-react'
import { COMPANY } from '@/data/legal'

const PAGE_LINKS = [
  { to: '/services', label: '服务与报价' },
  { to: '/cases', label: '案例' },
  { to: '/contact', label: '联系我们' },
]

const LEGAL = [
  { to: '/legal/terms', label: '服务条款' },
  { to: '/legal/privacy', label: '隐私政策' },
  { to: '/legal/refund', label: '退款政策' },
]

const NAV = [
  { hash: '#services', label: '服务' },
  { hash: '#process', label: '流程' },
  { hash: '#deposit', label: '预定' },
  { hash: '#about', label: '关于' },
  { hash: '#faq', label: 'FAQ' },
]

export default function Footer() {
  const { pathname } = useLocation()
  const isHome = pathname === '/'

  return (
    <footer id="contact" className="relative overflow-hidden bg-[#2e3060] text-white">
      {/* decorative */}
      <div className="animate-blob absolute -left-24 top-0 h-72 w-72 rounded-full bg-[#f27dab]/20 blur-3xl" />
      <div className="animate-blob absolute -right-24 bottom-0 h-72 w-72 rounded-full bg-[#8b5fbf]/20 blur-3xl [animation-delay:-7s]" />

      <div className="relative mx-auto max-w-6xl px-4 py-20">
        {/* CTA */}
        <div className="reveal text-center">
          <Flower2 className="mx-auto h-10 w-10 text-[#f27dab]" />
          <h2 className="mt-5 text-3xl font-black leading-snug sm:text-4xl">
            有一个想法？
            <br className="sm:hidden" />
            让它在这里<span className="text-[#f9b8d2]">开花</span>。
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-sm leading-relaxed text-white/60 md:text-base">
            无论是一个完整的项目，还是一个还没成型的点子，都欢迎来聊聊。
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <a
              href="mailto:Sakimu99@qq.com"
              className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-[#f27dab] to-[#8b5fbf] px-8 py-3.5 text-sm font-bold text-white shadow-lg shadow-pink-500/30 transition-transform hover:scale-105"
            >
              <Mail className="h-4 w-4" />
              Sakimu99@qq.com
            </a>
            {isHome ? (
              <a
                href="#top"
                className="inline-flex items-center gap-2 rounded-full border border-white/20 px-8 py-3.5 text-sm font-bold text-white/80 transition-colors hover:border-[#f27dab] hover:text-[#f9b8d2]"
              >
                回到顶部
              </a>
            ) : (
              <Link
                to="/"
                className="inline-flex items-center gap-2 rounded-full border border-white/20 px-8 py-3.5 text-sm font-bold text-white/80 transition-colors hover:border-[#f27dab] hover:text-[#f9b8d2]"
              >
                回到首页
              </Link>
            )}
          </div>
        </div>

        {/* 经营信息：主体 / 服务 / 条款 */}
        <div className="mt-16 grid gap-8 border-t border-white/10 pt-10 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <div className="text-[11px] font-bold tracking-[0.2em] text-[#f9b8d2]">服务</div>
            <ul className="mt-3 space-y-2 text-white/60">
              {PAGE_LINKS.map((item) => (
                <li key={item.to}>
                  <Link to={item.to} className="transition-colors hover:text-[#f9b8d2]">
                    {item.label}
                  </Link>
                </li>
              ))}
              <li>
                <Link to="/#deposit" className="transition-colors hover:text-[#f9b8d2]">
                  预定定金 ¥5
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <div className="text-[11px] font-bold tracking-[0.2em] text-[#f9b8d2]">条款</div>
            <ul className="mt-3 space-y-2 text-white/60">
              {LEGAL.map((item) => (
                <li key={item.to}>
                  <Link to={item.to} className="transition-colors hover:text-[#f9b8d2]">
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div className="sm:col-span-2">
            <div className="text-[11px] font-bold tracking-[0.2em] text-[#f9b8d2]">经营主体</div>
            <ul className="mt-3 space-y-2 leading-relaxed text-white/60">
              <li>{COMPANY.fullName}</li>
              <li>{COMPANY.city}</li>
              <li>
                邮箱{' '}
                <a href={`mailto:${COMPANY.email}`} className="transition-colors hover:text-[#f9b8d2]">
                  {COMPANY.email}
                </a>
              </li>
              <li className="text-white/40">
                本站在售服务与报价见 <Link to="/services" className="underline decoration-white/30 hover:text-[#f9b8d2]">服务与报价</Link>，
                在线支付由支付宝提供担保交易。
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-16 border-t border-white/10 pt-8">
          <div className="flex flex-col items-center justify-between gap-6 md:flex-row">
            <div className="flex items-center gap-3">
              <img
                src="/assets/logo-mark.webp"
                alt="咲梦 Logo"
                width={40}
                height={40}
                decoding="async"
                className="h-10 w-10 rounded-full bg-white/90 object-cover p-0.5"
              />
              <div>
                <div className="text-sm font-bold">咲梦信息科技工作室</div>
                <div className="text-xs text-white/50">SAKIMU TECH STUDIO</div>
              </div>
            </div>

            <nav aria-label="页脚导航" className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-xs text-white/60">
              {NAV.map((l) =>
                isHome ? (
                  <a key={l.hash} href={l.hash} className="transition-colors hover:text-[#f9b8d2]">
                    {l.label}
                  </a>
                ) : (
                  <Link key={l.hash} to={`/${l.hash}`} className="transition-colors hover:text-[#f9b8d2]">
                    {l.label}
                  </Link>
                ),
              )}
              <Link to="/contact" className="transition-colors hover:text-[#f9b8d2]">
                联系
              </Link>
            </nav>
          </div>

          <p className="mt-8 text-center text-xs leading-relaxed text-white/40">
            © 2026 咲梦信息科技工作室 · 用代码创造美好未来 ✿
          </p>
          <p className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-center text-xs leading-relaxed text-white/30">
            <a
              href="https://beian.miit.gov.cn/"
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors hover:text-white/60"
            >
              皖ICP备2026022746号-1
            </a>
            <a
              href="http://www.beian.gov.cn/portal/registerSystemInfo?recordcode=34012102000965"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 transition-colors hover:text-white/60"
            >
              <svg
                viewBox="0 0 20 20"
                fill="currentColor"
                className="h-3.5 w-3.5"
                aria-hidden
              >
                <path d="M10 1l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V4l7-3zm0 4a3 3 0 100 6 3 3 0 000-6z" />
              </svg>
              皖公网安备34012102000965号
            </a>
          </p>
        </div>
      </div>
    </footer>
  )
}
