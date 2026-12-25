/**
 * 离线运行时验证脚本（npm run verify:runtime）：
 * 在 127.0.0.1 随机端口通过 createApp() 托管 dist/（含真实 CSP 与安全响应头），
 * 验证 8 条路由 × 桌面/移动端（16/16）：零 CSP 违规、零控制台/页面错误、零横向溢出、
 * 单一 <h1>、地标与跳过导航、外链 noopener noreferrer、图片尺寸与轻量 logo-mark、
 * 敏感页 noindex 头+meta、移动端菜单 Escape 关闭、Admin 空口令告警与 Deposit 表单校验。
 */
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createApp } from '../server/index.mjs'
import { buildAlipayConfig } from '../shared/config.js'
import { createService } from '../shared/service.js'
import { createKvStore } from '../shared/store-kv.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST = path.join(ROOT, 'dist')

const ROUTES = [
  { path: '/', hasShell: true, expectNoIndex: false },
  { path: '/services', hasShell: true, expectNoIndex: false },
  { path: '/cases', hasShell: true, expectNoIndex: false },
  { path: '/contact', hasShell: true, expectNoIndex: false },
  { path: '/legal/terms', hasShell: true, expectNoIndex: false },
  { path: '/pay', hasShell: true, expectNoIndex: true },
  { path: '/deposit/result', hasShell: false, expectNoIndex: true },
  { path: '/deposit/admin', hasShell: false, expectNoIndex: true },
]

function createMemoryKv() {
  const map = new Map()
  return {
    async get(key) {
      return map.get(key)?.value ?? null
    },
    async put(key, value, options = {}) {
      map.set(key, { value: String(value), metadata: options.metadata ?? null })
    },
    async list({ prefix = '' } = {}) {
      const keys = []
      for (const [name, entry] of map.entries()) {
        if (name.startsWith(prefix)) keys.push({ name, metadata: entry.metadata })
      }
      return { keys, list_complete: true }
    },
  }
}

const ADMIN_TOKEN = 'verify-runtime-ephemeral-token'

async function startRuntimeServer() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const shared = buildAlipayConfig({
    PUBLIC_BASE_URL: 'https://sakimu.cn',
    ALIPAY_ENV: 'prod',
    ALIPAY_APP_ID: '2021000000000000',
    ALIPAY_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
    ALIPAY_PUBLIC_KEY: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    ADMIN_TOKEN,
    DEPOSIT_AMOUNT: '5.00',
  })
  const config = { port: 0, publicDir: DIST, dataDir: DIST, ...shared }
  const service = createService({ config, store: createKvStore(createMemoryKv()) })
  const { app } = createApp({ config, service, alipayReady: true, enableRequestLog: false })

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const { port } = server.address()
  return { server, origin: `http://127.0.0.1:${port}` }
}

function findChromiumExecutable(chromium) {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH && existsSync(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH)) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  }
  const defaultPath = chromium.executablePath?.()
  if (defaultPath && existsSync(defaultPath)) return defaultPath

  const cacheRoot =
    process.platform === 'win32'
      ? path.join(process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local'), 'ms-playwright')
      : process.platform === 'darwin'
        ? path.join(homedir(), 'Library', 'Caches', 'ms-playwright')
        : path.join(homedir(), '.cache', 'ms-playwright')

  if (!existsSync(cacheRoot)) return undefined
  const dirs = readdirSync(cacheRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .reverse()

  for (const dir of dirs) {
    const rels =
      process.platform === 'win32'
        ? ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe', 'chrome-headless-shell-win64/chrome-headless-shell.exe']
        : process.platform === 'darwin'
          ? ['chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium']
          : ['chrome-linux/chrome', 'chrome-linux/headless_shell']
    for (const rel of rels) {
      const full = path.join(cacheRoot, dir, rel)
      if (existsSync(full)) return full
    }
  }
  return undefined
}

async function loadNodePlaywright() {
  const candidates = []
  if (process.env.PLAYWRIGHT_CORE_PATH) {
    candidates.push(pathToFileURL(path.resolve(process.env.PLAYWRIGHT_CORE_PATH)).href)
  }
  candidates.push('playwright-core', 'playwright')
  for (const spec of candidates) {
    try {
      const mod = await import(spec)
      if (mod?.chromium) return mod.chromium
    } catch {
      /* try next */
    }
  }
  return null
}

async function runWithNodePlaywright(chromium, origin) {
  const executablePath = findChromiumExecutable(chromium)
  const browser = await chromium.launch(executablePath ? { executablePath } : {})
  const failures = []
  let checks = 0

  try {
    for (const [vpName, viewport] of [
      ['desktop', { width: 1440, height: 900 }],
      ['mobile', { width: 390, height: 844 }],
    ]) {
      const context = await browser.newContext({ viewport })
      for (const spec of ROUTES) {
        const page = await context.newPage()
        const consoleErrs = []
        const pageErrs = []
        const badAssets = []

        await page.addInitScript(() => {
          globalThis.__cspViolations = []
          document.addEventListener('securitypolicyviolation', (e) => {
            globalThis.__cspViolations.push({ directive: e.violatedDirective, blocked: e.blockedURI })
          })
        })
        page.on('console', (m) => {
          if (m.type() === 'error') consoleErrs.push(m.text())
        })
        page.on('pageerror', (e) => pageErrs.push(String(e)))
        page.on('response', (r) => {
          if (r.url().includes('/assets/') && r.status() >= 400) badAssets.push(`${r.status()} ${r.url()}`)
        })

        const resp = await page.goto(`${origin}${spec.path}`, { waitUntil: 'networkidle' })
        await page.waitForTimeout(120)
        const hdrs = resp ? resp.headers() : {}

        const info = await page.evaluate(() => {
          const ovfX = Math.max(0, document.documentElement.scrollWidth - window.innerWidth)
          const h1Count = document.querySelectorAll('h1').length
          const main = document.querySelector('main')
          const headerInMain = main ? Boolean(main.querySelector('header')) : false
          const footerInMain = main ? Boolean(main.querySelector('footer')) : false
          const skipLink = Boolean(document.querySelector('a.skip-link[href="#main-content"]'))
          const mainHasId = Boolean(document.querySelector('main#main-content'))
          const badBlank = [...document.querySelectorAll('a[target="_blank"]')].filter((a) => {
            const rel = (a.getAttribute('rel') || '').toLowerCase()
            return !(rel.includes('noopener') && rel.includes('noreferrer'))
          }).length
          const imgs = [...document.querySelectorAll('img')].map((img) => ({
            src: img.getAttribute('src') || '',
            alt: img.getAttribute('alt') || '',
            wAttr: img.getAttribute('width'),
            hAttr: img.getAttribute('height'),
            complete: img.complete,
            natW: img.naturalWidth,
          }))
          const unlabeledControls = [
            ...document.querySelectorAll('input:not([type="hidden"]), textarea, select'),
          ].filter((el) => {
            if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) return false
            if (el.closest('label')?.textContent?.trim()) return false
            const id = el.getAttribute('id')
            return !(id && document.querySelector(`label[for="${CSS.escape(id)}"]`))
          }).length
          const untypedButtons = [...document.querySelectorAll('button')].filter((b) => !b.getAttribute('type')).length
          const robots = document.querySelector('meta[name="robots"]')?.getAttribute('content') || ''
          const canonical = document.querySelector('link[rel="canonical"]')?.getAttribute('href') || ''
          const ogUrl = document.querySelector('meta[property="og:url"]')?.getAttribute('content') || ''
          return {
            ovfX,
            h1Count,
            hasMain: Boolean(main),
            headerInMain,
            footerInMain,
            skipLink,
            mainHasId,
            badBlank,
            imgs,
            unlabeledControls,
            untypedButtons,
            robots,
            canonical,
            ogUrl,
            cspViolations: globalThis.__cspViolations || [],
          }
        })

        // Interactive regressions
        if (vpName === 'mobile' && spec.path === '/') {
          const btn = page.locator('button[aria-controls="mobile-nav-menu"]')
          if ((await btn.getAttribute('aria-expanded')) !== 'false') failures.push('mobile nav initial aria-expanded != false')
          await btn.click()
          if ((await btn.getAttribute('aria-expanded')) !== 'true') failures.push('mobile nav open aria-expanded != true')
          await page.keyboard.press('Escape')
          if ((await btn.getAttribute('aria-expanded')) !== 'false') failures.push('mobile nav Escape did not close')
        }
        if (vpName === 'desktop' && spec.path === '/') {
          await page.locator('#deposit button[type="submit"]').click()
          const alertText = await page.locator('#deposit [role="alert"]').textContent()
          if (!alertText || !alertText.includes('称呼')) failures.push(`deposit empty validation missing: ${alertText}`)

          // 首页 FAQ 实时关键词检索与一键重置（0 网络请求）
          await page.fill('#faq-search', 'NDA')
          const faqMatchCnt = await page.locator('[data-faq-item]').count()
          const faqStatusTxt = (await page.locator('[data-faq-status]').textContent()) || ''
          await page.fill('#faq-search', 'zzzzfaqnomatch')
          const faqEmptyCnt = await page.locator('[data-faq-item]').count()
          await page.click('[data-faq-reset]')
          const faqRestoredCnt = await page.locator('[data-faq-item]').count()
          if (faqMatchCnt !== 1 || !faqStatusTxt.includes('命中 1 / 5') || faqEmptyCnt !== 0 || faqRestoredCnt !== 5) {
            failures.push(`home FAQ search/reset failed (match=${faqMatchCnt}, status=${faqStatusTxt}, empty=${faqEmptyCnt}, restored=${faqRestoredCnt})`)
          }
        }
        if (vpName === 'desktop' && spec.path === '/deposit/admin') {
          await page.locator('form button[type="submit"]').click()
          const alertText = await page.locator('form [role="alert"]').textContent()
          if (!alertText || !alertText.includes('口令')) failures.push(`admin login blank-token alert missing: ${alertText}`)
        }
        if (vpName === 'desktop' && spec.path === '/pay') {
          const alertText = await page.locator('[role="alert"]').textContent()
          if (!alertText || !alertText.includes('订单号')) failures.push(`/pay missing-order alert missing: ${alertText}`)
        }
        if (vpName === 'desktop' && spec.path === '/contact') {
          const copyBtnCount = await page.locator('button[type="button"][aria-live="polite"]').count()
          if (copyBtnCount < 1) failures.push('/contact copy button missing aria-live="polite"')
        }
        if (spec.path === '/contact') {
          const initScore = await page.locator('[data-brief-readiness]').getAttribute('data-readiness-score')
          await page.click('[data-brief-type="管理系统"]')
          await page.fill('#brief-goal', '内部审批与监控告警中台')
          const midScore = await page.locator('[data-brief-readiness]').getAttribute('data-readiness-score')
          await page.fill('#brief-goal', '内部审批与监控告警中台，需要多角色权限隔离与定时审计巡检看板')
          await page.fill('#brief-contact', 'client@sakimu.cn')
          const fullScore = await page.locator('[data-brief-readiness]').getAttribute('data-readiness-score')
          const fullLevel = await page.locator('[data-brief-readiness]').getAttribute('data-readiness-level')
          const previewText = (await page.locator('[data-brief-preview]').textContent()) || ''
          const estHref = (await page.locator('[data-brief-to-estimator]').getAttribute('href')) || ''
          await page.click('[data-brief-copy]')
          const briefStatus = (await page.locator('[data-brief-status]').textContent()) || ''
          await page.click('[data-brief-download]')
          const briefDlStatus = (await page.locator('[data-brief-status]').textContent()) || ''
          const slaChecklistText = (await page.locator('[data-brief-sla-checklist]').textContent()) || ''
          const printBtnCount = await page.locator('[data-brief-print]').count()
          await page.emulateMedia({ media: 'print' })
          const contactPrintOk = await page.evaluate(() => {
            const hdr = document.querySelector('header')
            const ftr = document.querySelector('footer')
            const btn = document.querySelector('[data-brief-print]')
            const readiness = document.querySelector('[data-brief-readiness]')
            const sla = document.querySelector('[data-brief-sla-checklist]')
            return (
              (!hdr || getComputedStyle(hdr).display === 'none') &&
              (!ftr || getComputedStyle(ftr).display === 'none') &&
              Boolean(btn && getComputedStyle(btn.parentElement || btn).display === 'none') &&
              Boolean(readiness && getComputedStyle(readiness).display === 'none') &&
              Boolean(sla && getComputedStyle(sla).display !== 'none')
            )
          })
          await page.emulateMedia({ media: 'screen' })
          if (
            initScore !== '45' ||
            midScore !== '60' ||
            fullScore !== '100' ||
            fullLevel !== '高质量需求' ||
            !previewText.includes('项目类型：管理系统') ||
            !previewText.includes('内部审批与监控告警中台') ||
            !estHref.includes('est_type=admin-ops') ||
            !briefStatus.includes('已复制') ||
            !briefDlStatus.includes('sakimu-project-brief.md') ||
            !slaChecklistText.includes('交付确认清单') ||
            printBtnCount !== 1 ||
            !contactPrintOk
          ) {
            failures.push(`${vpName} /contact brief builder or readiness/print SLA failed (scores=${initScore}->${midScore}->${fullScore}/${fullLevel}, href=${estHref}, status=${briefStatus}, dl=${briefDlStatus}, printOk=${contactPrintOk})`)
          }
        }
        if (spec.path === '/services') {
          if ((await page.locator('[data-compare-row]').count()) !== 4) {
            failures.push(`${vpName} /services comparison matrix did not render 4 rows`)
          }
          await page.click('[data-compare-pkg="admin-ops"]')
          const pressed = await page.locator('[data-compare-pkg="admin-ops"]').getAttribute('aria-pressed')
          const rowHighlighted = await page.locator('[data-compare-row="admin-ops"]').getAttribute('data-highlighted')
          if (pressed !== 'true' || rowHighlighted !== 'true') {
            failures.push(`${vpName} /services comparison highlight toggle failed (pressed=${pressed}, row=${rowHighlighted})`)
          }
          await page.click('[data-services-copy-matrix]')
          const matrixCopyStatus = (await page.locator('[data-services-copy-status]').textContent()) || ''
          if (!matrixCopyStatus.includes('已复制 4 档服务方案对比清单')) {
            failures.push(`${vpName} /services matrix copy failed (status=${matrixCopyStatus})`)
          }
          // 交付能力与 SLA 矩阵分类 + 关键词筛选与重置（0 网络请求）
          await page.click('[data-sla-category="源码与运维"]')
          const slaCatCount = await page.locator('[data-sla-item]').count()
          await page.click('[data-sla-category="全部"]')
          await page.fill('[data-sla-search]', 'NDA')
          const slaSearchCount = await page.locator('[data-sla-item]').count()
          await page.click('[data-sla-reset]')
          const slaRestoredCount = await page.locator('[data-sla-item]').count()
          if (slaCatCount !== 2 || slaSearchCount !== 1 || slaRestoredCount !== 8) {
            failures.push(`${vpName} /services SLA matrix filter failed (cat=${slaCatCount}, search=${slaSearchCount}, restored=${slaRestoredCount})`)
          }
          // 分档位 4 阶段交付里程碑时间线切换（0 网络请求）
          const initTimelineStages = await page.locator('[data-delivery-timeline-section] [data-timeline-stage]').count()
          await page.click('[data-timeline-tier="admin-ops"]')
          const adminOpsPressed = await page.locator('[data-timeline-tier="admin-ops"]').getAttribute('aria-pressed')
          const adminOpsSummary = (await page.locator('[data-timeline-summary]').textContent()) || ''
          await page.click('[data-timeline-tier="ai-agent"]')
          const aiSummary = (await page.locator('[data-timeline-summary]').textContent()) || ''
          if (
            initTimelineStages !== 4 ||
            adminOpsPressed !== 'true' ||
            !adminOpsSummary.includes('22 工作日') ||
            !aiSummary.includes('18 工作日')
          ) {
            failures.push(`${vpName} /services delivery timeline toggle failed (stages=${initTimelineStages}, pressed=${adminOpsPressed}, adminOps=${adminOpsSummary}, ai=${aiSummary})`)
          }
          // 双方案并排差额对比 + 复制报价对比 (.md) + @media print 隐藏按钮（0 网络请求）
          await page.selectOption('[data-services-compare-select-a]', 'web-fullstack')
          await page.selectOption('[data-services-compare-select-b]', 'admin-ops')
          const cmpPriceDelta = ((await page.locator('[data-compare-price-delta]').textContent()) || '').trim()
          const cmpDaysDelta = ((await page.locator('[data-compare-days-delta]').textContent()) || '').trim()
          await page.click('[data-services-compare-copy]')
          const cmpCopyStatus = (await page.locator('[data-services-compare-status]').textContent()) || ''
          await page.emulateMedia({ media: 'print' })
          const svcPrintOk = await page.evaluate(() => {
            const copyBtn = document.querySelector('[data-services-compare-copy]')
            const printBtn = document.querySelector('[data-services-compare-print]')
            const card = document.querySelector('[data-services-compare]')
            return (
              Boolean(copyBtn && getComputedStyle(copyBtn).display === 'none') &&
              Boolean(printBtn && getComputedStyle(printBtn).display === 'none') &&
              Boolean(card && getComputedStyle(card).display !== 'none')
            )
          })
          await page.emulateMedia({ media: 'screen' })
          if (
            cmpPriceDelta !== '+¥8,500' ||
            cmpDaysDelta !== '+12 工作日' ||
            !cmpCopyStatus.includes('已复制') ||
            !svcPrintOk
          ) {
            failures.push(`${vpName} /services 2-package diff/copy/print failed (price=${cmpPriceDelta}, days=${cmpDaysDelta}, status=${cmpCopyStatus}, printOk=${svcPrintOk})`)
          }
        }
        if (spec.path === '/cases') {
          await page.click('[data-case-kind="AI 应用"]')
          if ((await page.locator('[data-case-card]').count()) !== 1) {
            failures.push(`${vpName} /cases kind filter did not narrow to 1 card`)
          }
          await page.click('[data-case-kind=""]')
          await page.click('[data-case-tech="RAG"]')
          if (
            (await page.locator('[data-case-card]').count()) !== 1 ||
            (await page.locator('[data-case-tech="RAG"]').getAttribute('aria-pressed')) !== 'true'
          ) {
            failures.push(`${vpName} /cases tech-stack filter did not narrow to 1 card for RAG`)
          }
          await page.click('[data-case-tech=""]')
          if ((await page.locator('[data-case-card]').count()) !== 3) {
            failures.push(`${vpName} /cases tech-stack clear did not restore 3 cards`)
          }
          await page.fill('#cases-search', 'KV')
          if ((await page.locator('[data-case-card]').count()) !== 1) {
            failures.push(`${vpName} /cases search filter did not narrow to 1 card for KV`)
          }
          await page.fill('#cases-search', 'zzzznomatch999')
          if ((await page.locator('[data-case-card]').count()) !== 0) {
            failures.push(`${vpName} /cases unmatched search should show 0 cards`)
          }
          await page.click('[data-cases-empty-reset]')
          if ((await page.locator('[data-case-card]').count()) !== 3) {
            failures.push(`${vpName} /cases empty-state reset did not restore 3 cards`)
          }
          await page.click('[data-case-detail="ai-rag-demo"]')
          await page.locator('[data-case-dialog]', { hasText: '技术架构要点' }).waitFor({ timeout: 5000 })
          await page.keyboard.press('Escape')
          await page.locator('[data-case-dialog]').waitFor({ state: 'detached', timeout: 5000 })

          // 双案例横向对比工作台 E2E（选中 2 个 -> 展开 5 维对比表 + /contact CTA -> 清空）
          await page.click('[data-case-compare-toggle="studio-site"]')
          await page.click('[data-case-compare-toggle="ai-rag-demo"]')
          const compareRows = await page.locator('[data-case-compare-table] [data-case-compare-row]').count()
          const compareCtaHref = (await page.locator('[data-case-compare-cta]').getAttribute('href')) || ''
          const compareOvf = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth))
          await page.click('[data-case-compare-clear]')
          const compareGone = (await page.locator('[data-case-compare-panel]').count()) === 0
          if (compareRows !== 5 || !compareCtaHref.startsWith('/contact?brief_type=') || compareOvf > 0 || !compareGone) {
            failures.push(`${vpName} /cases compare workbench failed (rows=${compareRows}, href=${compareCtaHref}, ovf=${compareOvf}, cleared=${compareGone})`)
          }
        }

        checks += 1
        const errs = []
        if (!hdrs['content-security-policy']) errs.push('missing_csp_header')
        if (info.cspViolations.length) errs.push(`csp=${JSON.stringify(info.cspViolations)}`)
        if (consoleErrs.length) errs.push(`console=${consoleErrs.join('; ')}`)
        if (pageErrs.length) errs.push(`pageerr=${pageErrs.join('; ')}`)
        if (badAssets.length) errs.push(`badAssets=${badAssets.join('; ')}`)
        if (info.ovfX > 0) errs.push(`ovfX=${info.ovfX}`)
        if (info.h1Count !== 1) errs.push(`h1=${info.h1Count}`)
        if (!info.hasMain || info.headerInMain || info.footerInMain) errs.push('bad_landmarks')
        if (spec.hasShell && (!info.skipLink || !info.mainHasId)) errs.push('missing_skip_or_main_id')
        if (info.badBlank > 0) errs.push(`badBlank=${info.badBlank}`)
        if (info.unlabeledControls > 0) errs.push(`unlabeledControls=${info.unlabeledControls}`)
        if (info.untypedButtons > 0) errs.push(`untypedButtons=${info.untypedButtons}`)
        for (const im of info.imgs) {
          if (!im.alt || !im.wAttr || !im.hAttr || !im.complete || im.natW <= 0) errs.push(`img_issue=${JSON.stringify(im)}`)
          if (spec.path !== '/' && im.src.includes('logo-transparent.webp')) errs.push(`heavy_logo=${im.src}`)
        }
        if (spec.expectNoIndex) {
          if (!info.robots.includes('noindex')) errs.push(`meta_robots=${info.robots}`)
          if (info.canonical) errs.push(`noindex_canonical=${info.canonical}`)
          if (!(hdrs['x-robots-tag'] || '').includes('noindex')) errs.push(`hdr_robots=${hdrs['x-robots-tag']}`)
          if ((hdrs['cache-control'] || '') !== 'no-store') errs.push(`hdr_cache=${hdrs['cache-control']}`)
        } else {
          const expectedUrl = `https://sakimu.cn${spec.path}`
          if (info.canonical !== expectedUrl) errs.push(`canonical=${info.canonical}!==${expectedUrl}`)
          if (info.ogUrl !== expectedUrl) errs.push(`og_url=${info.ogUrl}!==${expectedUrl}`)
        }

        if (errs.length) failures.push(`${vpName} ${spec.path}: ${errs.join(', ')}`)
        else console.log(`  ✓ ${vpName.padEnd(7)} ${spec.path.padEnd(16)} CSP=OK ovfX=0 h1=1 imgs=${info.imgs.length}`)

        await page.close()
      }
      await context.close()
    }

    // 交互 E2E：键盘跳过导航 -> 首页下单 -> /pay 订单展示 -> /deposit/admin 空口令/错误口令(401)/正确登录/筛选/退出
    const e2eContext = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const e2ePage = await e2eContext.newPage()
    const e2ePageErrs = []
    await e2ePage.addInitScript(() => {
      globalThis.__cspViolations = []
      document.addEventListener('securitypolicyviolation', (e) => {
        globalThis.__cspViolations.push({ directive: e.violatedDirective, blocked: e.blockedURI })
      })
    })
    e2ePage.on('pageerror', (e) => e2ePageErrs.push(String(e)))

    await e2ePage.goto(`${origin}/services`, { waitUntil: 'networkidle' })
    let deepLinkApiHits = 0
    const onDeepLinkReq = (req) => {
      if (req.url().includes('/api/') && !req.url().includes('/api/deposit/config')) deepLinkApiHits += 1
    }
    e2ePage.on('request', onDeepLinkReq)
    await e2ePage.click('[data-service-estimate="ai-agent"]')
    await e2ePage.waitForURL(/\?est_type=ai-agent.*#estimator/, { timeout: 5000 })
    await e2ePage.locator('[data-estimator-type="ai-agent"][aria-pressed="true"]').waitFor({ timeout: 5000 })
    const ragPreselected = await e2ePage.locator('[data-estimator-module="ai-rag"]').getAttribute('aria-pressed')
    e2ePage.off('request', onDeepLinkReq)
    if (deepLinkApiHits !== 0 || ragPreselected !== 'true') {
      failures.push(`e2e: /services -> estimator deep-link failed (apiHits=${deepLinkApiHits}, rag=${ragPreselected})`)
    } else {
      console.log('  ✓ e2e     /services comparison -> estimator deep-link (0 API reqs)')
    }

    // /services 4 阶段交付时间线 CTA -> /contact 预填简报 + 实时 4 阶段交付节点预览（0 额外业务 API 请求）
    await e2ePage.goto(`${origin}/services`, { waitUntil: 'networkidle' })
    await e2ePage.click('[data-timeline-tier="ai-agent"]')
    let tlContactApiHits = 0
    const onTlContactReq = (req) => {
      if (req.url().includes('/api/') && !req.url().includes('/api/deposit/config')) tlContactApiHits += 1
    }
    e2ePage.on('request', onTlContactReq)
    await e2ePage.click('[data-timeline-to-contact="ai-agent"]')
    await e2ePage.waitForURL(/\/contact\?brief_type=.*#brief-builder/, { timeout: 5000 })
    await e2ePage.locator('[data-brief-prefilled]').waitFor({ timeout: 5000 })
    const contactTlTier = await e2ePage.locator('[data-contact-timeline-preview]').getAttribute('data-contact-timeline-preview')
    const contactTlStages = await e2ePage.locator('[data-contact-timeline-stage]').count()
    e2ePage.off('request', onTlContactReq)
    if (tlContactApiHits !== 0 || contactTlTier !== 'ai-agent' || contactTlStages !== 4) {
      failures.push(`e2e: /services timeline -> /contact preview failed (apiHits=${tlContactApiHits}, tier=${contactTlTier}, stages=${contactTlStages})`)
    } else {
      console.log('  ✓ e2e     /services timeline CTA -> /contact 4-stage preview (0 API reqs)')
    }

    // /cases 详情抽屉 -> 规格书复制 + 双案例对比简报复制 + @media print 隐藏按钮 + /contact 白名单预填简报（0 额外业务 API 请求）
    await e2ePage.goto(`${origin}/cases`, { waitUntil: 'networkidle' })
    let caseDeepApiHits = 0
    const onCaseDeepReq = (req) => {
      if (req.url().includes('/api/') && !req.url().includes('/api/deposit/config')) caseDeepApiHits += 1
    }
    e2ePage.on('request', onCaseDeepReq)
    await e2ePage.click('[data-case-copy-spec="studio-site"]')
    await e2ePage.locator('[data-case-compare-status]', { hasText: '已复制「咲梦工作室官网」交付规格书 Markdown' }).waitFor({ timeout: 5000 })
    await e2ePage.click('[data-case-compare-toggle="studio-site"]')
    await e2ePage.click('[data-case-compare-toggle="payment-admin"]')
    await e2ePage.click('[data-case-compare-copy]')
    await e2ePage.locator('[data-case-compare-status]', { hasText: '已复制双案例横向对比简报 Markdown' }).waitFor({ timeout: 5000 })
    await e2ePage.emulateMedia({ media: 'print' })
    const casesPrintBtnDisp = await e2ePage.evaluate(() => {
      const el = document.querySelector('[data-cases-print]')
      return el ? getComputedStyle(el).display : 'missing'
    })
    await e2ePage.emulateMedia({ media: 'screen' })
    if (casesPrintBtnDisp !== 'none') {
      failures.push(`e2e: /cases print button did not hide under @media print (disp=${casesPrintBtnDisp})`)
    }
    await e2ePage.click('[data-case-compare-clear]')
    await e2ePage.click('[data-case-detail="payment-admin"]')
    await e2ePage.locator('[data-case-dialog]', { hasText: '标准交付清单' }).waitFor({ timeout: 5000 })
    await e2ePage.click('[data-case-to-brief="payment-admin"]')
    await e2ePage.waitForURL(/\/contact\?brief_type=.*#brief-builder/, { timeout: 5000 })
    await e2ePage.locator('[data-brief-prefilled]').waitFor({ timeout: 5000 })
    const prefilledBtnState = await e2ePage.locator('[data-brief-type="管理系统"]').getAttribute('aria-pressed')
    const prefilledPreview = (await e2ePage.locator('[data-brief-preview]').textContent()) || ''
    e2ePage.off('request', onCaseDeepReq)
    if (
      caseDeepApiHits !== 0 ||
      prefilledBtnState !== 'true' ||
      !prefilledPreview.includes('在线支付与订单后台样例')
    ) {
      failures.push(
        `e2e: /cases -> /contact brief deep-link failed (apiHits=${caseDeepApiHits}, pressed=${prefilledBtnState})`,
      )
    } else {
      console.log('  ✓ e2e     /cases detail drawer -> /contact prefilled brief (0 API reqs)')
    }

    await e2ePage.goto(`${origin}/`, { waitUntil: 'networkidle' })
    await e2ePage.keyboard.press('Tab')
    const focusedSkip = await e2ePage.evaluate(() =>
      document.activeElement?.matches?.('a.skip-link[href="#main-content"]') ?? false,
    )
    if (!focusedSkip) failures.push('e2e: Tab did not focus skip-link on /')

    // 交互式估算器：选择类型/模块/加急 -> 3 阶段里程碑展示 -> 零网络请求 -> 一键直达 /contact 简报 & 带入定金表单
    let estimatorNetHits = 0
    const onEstimatorReq = () => {
      estimatorNetHits += 1
    }
    e2ePage.on('request', onEstimatorReq)
    const beforeBudget = (await e2ePage.locator('[data-estimator-budget]').textContent())?.trim() || ''
    const milestoneCount = await e2ePage.locator('[data-estimator-milestones] [data-milestone-stage]').count()
    await e2ePage.click('[data-estimator-type="admin-ops"]')
    await e2ePage.click('[data-estimator-module="payment"]')
    await e2ePage.click('[data-estimator-module="ops-deploy"]')
    await e2ePage.click('[data-estimator-urgency="fast"]')
    const afterBudget = (await e2ePage.locator('[data-estimator-budget]').textContent())?.trim() || ''
    const estToBriefHref = (await e2ePage.locator('[data-estimator-to-brief]').getAttribute('href')) || ''
    await e2ePage.click('[data-estimator-apply]')
    e2ePage.off('request', onEstimatorReq)
    const prefilledType = await e2ePage.locator('#deposit-type').inputValue()
    const prefilledRemark = await e2ePage.locator('#deposit-remark').inputValue()
    if (
      estimatorNetHits !== 0 ||
      milestoneCount !== 3 ||
      beforeBudget === afterBudget ||
      !estToBriefHref.startsWith('/contact?brief_type=') ||
      prefilledType !== '管理系统' ||
      !prefilledRemark.startsWith('[估算]')
    ) {
      failures.push(
        `e2e: estimator apply/milestones failed (net=${estimatorNetHits}, stages=${milestoneCount}, before=${beforeBudget}, after=${afterBudget}, briefHref=${estToBriefHref}, type=${prefilledType}, remark=${prefilledRemark})`,
      )
    } else {
      console.log(`  ✓ e2e     scope estimator 3-stage milestones -> deposit form (${prefilledType}, ${afterBudget}, 0 net reqs)`)
    }

    await e2ePage.fill('#deposit-name', 'E2E 验收客户')
    await e2ePage.fill('#deposit-contact', '13800009999')
    await e2ePage.click('button[aria-label="同意预定须知"]')
    await e2ePage.click('#deposit button[type="submit"]')
    await e2ePage.waitForURL(/\/pay\?no=SM/, { timeout: 10_000 })
    const createdOrderNo = new URL(e2ePage.url()).searchParams.get('no') || ''
    if (!createdOrderNo.startsWith('SM')) {
      failures.push(`e2e: deposit checkout did not navigate to /pay?no=SM...: ${e2ePage.url()}`)
    } else {
      await e2ePage.locator(`text=${createdOrderNo}`).first().waitFor({ timeout: 5000 })
      console.log(`  ✓ e2e     checkout -> /pay (${createdOrderNo})`)

      // /deposit/result?out_trade_no=... 电子凭据复制（零额外 API 请求）与 @media print 隐藏按钮验证
      await e2ePage.goto(`${origin}/deposit/result?out_trade_no=${encodeURIComponent(createdOrderNo)}`, { waitUntil: 'networkidle' })
      await e2ePage.locator('[data-receipt-copy]').waitFor({ timeout: 5000 })
      let receiptApiHits = 0
      const onReceiptReq = (req) => {
        if (req.url().includes('/api/')) receiptApiHits += 1
      }
      e2ePage.on('request', onReceiptReq)
      await e2ePage.click('[data-receipt-copy]')
      const receiptStatusText = (await e2ePage.locator('[data-receipt-status]').textContent()) || ''
      e2ePage.off('request', onReceiptReq)
      await e2ePage.emulateMedia({ media: 'print' })
      const receiptActionsPrintDisplay = await e2ePage.evaluate(() => {
        const el = document.querySelector('[data-receipt-actions]')
        return el ? getComputedStyle(el).display : 'missing'
      })
      await e2ePage.emulateMedia({ media: 'screen' })
      if (receiptApiHits !== 0 || !receiptStatusText.includes('已复制') || receiptActionsPrintDisplay !== 'none') {
        failures.push(
          `e2e: /deposit/result receipt copy/print failed (apiHits=${receiptApiHits}, status=${receiptStatusText}, printDisplay=${receiptActionsPrintDisplay})`,
        )
      } else {
        console.log('  ✓ e2e     /deposit/result receipt copy + @media print hide (0 API reqs)')
      }
    }

    // 首页估算器 -> /contact 需求简报一键直达（0 额外业务 API 请求）
    await e2ePage.goto(`${origin}/`, { waitUntil: 'networkidle' })
    await e2ePage.click('[data-estimator-type="admin-ops"]')
    let estBriefApiHits = 0
    const onEstBriefReq = (req) => {
      if (req.url().includes('/api/') && !req.url().includes('/api/deposit/config')) estBriefApiHits += 1
    }
    e2ePage.on('request', onEstBriefReq)
    await e2ePage.click('[data-estimator-to-brief]')
    await e2ePage.waitForURL(/\/contact\?brief_type=.*#brief-builder/, { timeout: 5000 })
    await e2ePage.locator('[data-brief-prefilled]').waitFor({ timeout: 5000 })
    const estBriefPressed = await e2ePage.locator('[data-brief-type="管理系统"]').getAttribute('aria-pressed')
    const estBriefPreview = (await e2ePage.locator('[data-brief-preview]').textContent()) || ''
    e2ePage.off('request', onEstBriefReq)
    if (estBriefApiHits !== 0 || estBriefPressed !== 'true' || !estBriefPreview.includes('[估算]')) {
      failures.push(
        `e2e: estimator -> /contact brief link failed (apiHits=${estBriefApiHits}, pressed=${estBriefPressed})`,
      )
    } else {
      console.log('  ✓ e2e     scope estimator -> /contact prefilled brief (0 API reqs)')
    }

    // /contact 本地草稿自动保存、刷新恢复、URL 深链优先覆盖与一键清除（0 额外 API 请求）
    await e2ePage.goto(`${origin}/contact`, { waitUntil: 'networkidle' })
    await e2ePage.click('[data-brief-type="小程序"]')
    await e2ePage.fill('#brief-goal', '离线草稿刷新恢复验收')
    await e2ePage.locator('[data-brief-draft-notice="saved"]').waitFor({ timeout: 5000 })
    await e2ePage.reload({ waitUntil: 'networkidle' })
    await e2ePage.locator('[data-brief-draft-notice="restored"]').waitFor({ timeout: 5000 })
    const restoredGoal = await e2ePage.locator('#brief-goal').inputValue()
    const restoredTypePressed = await e2ePage.locator('[data-brief-type="小程序"]').getAttribute('aria-pressed')
    await e2ePage.emulateMedia({ media: 'print' })
    const draftClearPrintDisp = await e2ePage.evaluate(() => {
      const el = document.querySelector('[data-brief-draft-clear]')
      return el ? getComputedStyle(el).display : 'missing'
    })
    await e2ePage.emulateMedia({ media: 'screen' })
    await e2ePage.click('[data-brief-draft-clear]')
    const clearedGoal = await e2ePage.locator('#brief-goal').inputValue()
    const clearedDraftRaw = await e2ePage.evaluate(() => localStorage.getItem('sakimu.contact.briefDraft.v1'))
    if (
      restoredGoal !== '离线草稿刷新恢复验收' ||
      restoredTypePressed !== 'true' ||
      draftClearPrintDisp !== 'none' ||
      clearedGoal !== '' ||
      clearedDraftRaw !== null
    ) {
      failures.push(
        `e2e: /contact local brief draft save/restore/clear failed (goal=${restoredGoal}, pressed=${restoredTypePressed}, print=${draftClearPrintDisp}, clearedGoal=${clearedGoal}, stored=${clearedDraftRaw})`,
      )
    } else {
      console.log('  ✓ e2e     /contact local brief draft save/restore/clear + @media print hide')
    }

    await e2ePage.goto(`${origin}/deposit/admin`, { waitUntil: 'networkidle' })
    await e2ePage.click('form button[type="submit"]')
    const blankAlert = await e2ePage.locator('#admin-login-error[role="alert"]').textContent()
    const invalidAttr = await e2ePage.locator('#admin-token').getAttribute('aria-invalid')
    if (!blankAlert?.includes('口令') || invalidAttr !== 'true') {
      failures.push(`e2e: admin blank validation failed (alert=${blankAlert}, aria-invalid=${invalidAttr})`)
    }

    await e2ePage.fill('#admin-token', 'wrong-admin-token-401')
    await e2ePage.click('form button[type="submit"]')
    await e2ePage.locator('#admin-login-error[role="alert"]').waitFor({ timeout: 5000 })
    const badCredAlert = await e2ePage.locator('#admin-login-error[role="alert"]').textContent()
    const clearedSession = await e2ePage.evaluate(() => sessionStorage.getItem('sakimu.admin.token'))
    if (!badCredAlert?.includes('失效') || clearedSession !== null) {
      failures.push(`e2e: admin invalid-token flow failed (alert=${badCredAlert}, session=${clearedSession})`)
    }

    await e2ePage.fill('#admin-token', ADMIN_TOKEN)
    await e2ePage.click('form button[type="submit"]')
    await e2ePage.locator(`text=${createdOrderNo}`).first().waitFor({ timeout: 5000 })
    const kpiText = (await e2ePage.locator('[aria-label="订单转化概览"]').textContent()) || ''
    if (!kpiText.includes('支付转化率') || !kpiText.includes('已收定金 (CNY)')) {
      failures.push(`e2e: admin conversion KPI cards missing: ${kpiText}`)
    }
    const netMetricsText = (await e2ePage.locator('[data-admin-net-metrics]').textContent()) || ''
    if (!netMetricsText.includes('净实收') || !netMetricsText.includes('平均客单价 AOV') || !netMetricsText.includes('退款率')) {
      failures.push(`e2e: admin net/AOV/refund metrics missing: ${netMetricsText}`)
    }
    const anomalyStatus = await e2ePage.locator('[data-admin-anomaly-banner]').getAttribute('data-anomaly-status')
    const anomalyText = (await e2ePage.locator('[data-admin-anomaly-banner]').textContent()) || ''
    if (anomalyStatus !== 'healthy' || !anomalyText.includes('经营健康')) {
      failures.push(`e2e: admin anomaly banner unexpected: status=${anomalyStatus} text=${anomalyText}`)
    }
    const recScorecardGrade = await e2ePage.locator('[data-admin-reconciliation-scorecard]').getAttribute('data-reconciliation-grade')
    const recScorecardText = (await e2ePage.locator('[data-admin-reconciliation-scorecard]').textContent()) || ''
    if (!recScorecardGrade || !recScorecardText.includes('资金对账健康评分卡') || !recScorecardText.includes('应收待付')) {
      failures.push(`e2e: admin reconciliation scorecard missing (grade=${recScorecardGrade}): ${recScorecardText}`)
    }
    const bnStatus = await e2ePage.locator('[data-admin-lifecycle-bottleneck]').getAttribute('data-bottleneck-status')
    const bnStage = await e2ePage.locator('[data-admin-lifecycle-bottleneck]').getAttribute('data-dominant-leakage')
    const bnText = (await e2ePage.locator('[data-admin-lifecycle-bottleneck]').textContent()) || ''
    const bnPkgCount = await e2ePage.locator('[data-bottleneck-package="管理系统"]').count()
    if (bnStatus !== 'watch' || bnStage !== 'none' || !bnText.includes('订单生命周期漏损与瓶颈诊断') || bnPkgCount !== 1) {
      failures.push(`e2e: admin lifecycle bottleneck panel invalid (status=${bnStatus}, stage=${bnStage}, pkg=${bnPkgCount}): ${bnText}`)
    }
    const agingBucketCount = await e2ePage.locator('[data-admin-aging-buckets] [data-aging-bucket]').count()
    const weeklyBucketCount = await e2ePage.locator('[data-admin-weekly-trend] [data-weekly-bucket]').count()
    const under1hText = (await e2ePage.locator('[data-aging-bucket="under_1h"]').textContent()) || ''
    if (agingBucketCount !== 4 || weeklyBucketCount !== 6 || !under1hText.includes('1 笔')) {
      failures.push(
        `e2e: admin 4-bucket aging or 6-week trend invalid (aging=${agingBucketCount}, weeks=${weeklyBucketCount}, under1h=${under1hText})`,
      )
    }
    const latencyFunnelText = (await e2ePage.locator('[data-admin-latency-funnel]').textContent()) || ''
    const tierRowCount = await e2ePage.locator('[data-funnel-tier="管理系统"]').count()
    if (!latencyFunnelText.includes('中位支付耗时') || !latencyFunnelText.includes('P95 支付耗时') || tierRowCount !== 1) {
      failures.push(`e2e: admin latency/tier funnel missing (tierRow=${tierRowCount}): ${latencyFunnelText}`)
    }
    const breakdownText = (await e2ePage.locator('[data-admin-type-breakdown]').textContent()) || ''
    if (!breakdownText.includes('管理系统') || !breakdownText.includes('订单 1')) {
      failures.push(`e2e: admin project-type breakdown card missing or stale: ${breakdownText}`)
    }
    const channelCardCount = await e2ePage.locator('[data-admin-channel-split] [data-channel-card]').count()
    const pageChannelText = (await e2ePage.locator('[data-channel-card="page"]').textContent()) || ''
    if (channelCardCount !== 3 || !pageChannelText.includes('订单 1')) {
      failures.push(`e2e: admin payment channel split invalid (cards=${channelCardCount}, page=${pageChannelText})`)
    }
    const cohortCardCount = await e2ePage.locator('[data-admin-customer-cohorts] [data-cohort-card]').count()
    const cohortText = (await e2ePage.locator('[data-admin-customer-cohorts]').textContent()) || ''
    if (cohortCardCount !== 2 || !cohortText.includes('复购率')) {
      failures.push(`e2e: admin customer cohorts card invalid (cards=${cohortCardCount}, text=${cohortText})`)
    }
    const daypartCardCount = await e2ePage.locator('[data-admin-daypart-cadence] [data-daypart-card]').count()
    const weekTypeCardCount = await e2ePage.locator('[data-admin-daypart-cadence] [data-weektype-card]').count()
    const daypartText = (await e2ePage.locator('[data-admin-daypart-cadence]').textContent()) || ''
    if (daypartCardCount !== 4 || weekTypeCardCount !== 2 || !daypartText.includes('高峰时段：') || !daypartText.includes('1 单')) {
      failures.push(`e2e: admin daypart cadence card invalid (dayparts=${daypartCardCount}, weekTypes=${weekTypeCardCount}, text=${daypartText})`)
    }
    const shareBannerText = (await e2ePage.locator('[data-admin-share-banner]').textContent()) || ''
    if (!shareBannerText.includes('100.0%') || !shareBannerText.includes('将导出 1 条')) {
      failures.push(`e2e: admin filtered-share banner invalid: ${shareBannerText}`)
    }
    const [csvResp] = await Promise.all([
      e2ePage.waitForResponse((r) => r.url().includes('/api/admin/orders/export') && r.request().method() === 'GET'),
      e2ePage.locator('button:has-text("导出 CSV")').click(),
    ])
    const csvRespHdrs = csvResp.headers()
    if (csvResp.status() !== 200 || !(csvRespHdrs['content-type'] || '').includes('text/csv') || csvRespHdrs['cache-control'] !== 'no-store') {
      failures.push(`e2e: admin CSV export response invalid: status=${csvResp.status()} headers=${JSON.stringify(csvRespHdrs)}`)
    }
    await e2ePage.locator('[role="status"]', { hasText: '已导出订单 CSV' }).waitFor({ timeout: 5000 })
    // 后台时间窗口 + 筛选小计 + 排序 + 检索 + 详情抽屉 (复制单号 + Escape 关闭) + 快捷状态胶囊过滤
    await e2ePage.click('[data-admin-window="7d"]')
    const winSummary = (await e2ePage.locator('[data-admin-filtered-summary]').textContent()) || ''
    if (!winSummary.includes('小计 ¥') || !winSummary.includes('筛选结果：1 条')) {
      failures.push(`e2e: admin 7d window summary invalid: ${winSummary}`)
    }
    await e2ePage.click('[data-admin-window="all"]')
    // 超 24h 待付快捷筛选切换 + 待付订单一键复制跟进文案（0 额外 API 请求）
    await e2ePage.click('[data-admin-aging-toggle]')
    const agingPressedOn = await e2ePage.locator('[data-admin-aging-toggle]').getAttribute('aria-pressed')
    const agingEmptyVisible = await e2ePage.locator('text=没有匹配当前检索条件的订单').isVisible()
    await e2ePage.click('[data-admin-aging-toggle]')
    const agingPressedOff = await e2ePage.locator('[data-admin-aging-toggle]').getAttribute('aria-pressed')
    let followUpApiHits = 0
    const onFollowUpReq = (req) => {
      if (req.url().includes('/api/')) followUpApiHits += 1
    }
    e2ePage.on('request', onFollowUpReq)
    await e2ePage.click(`[data-copy-followup="${createdOrderNo}"]`)
    await e2ePage.locator(`[data-copy-followup="${createdOrderNo}"]`, { hasText: '已复制文案' }).waitFor({ timeout: 5000 })
    await e2ePage.locator('[role="status"]', { hasText: `已复制订单 ${createdOrderNo} 的待付跟进文案` }).waitFor({ timeout: 5000 })
    await e2ePage.click('[data-admin-copy-reconciliation]')
    await e2ePage.locator('[data-admin-copy-reconciliation]', { hasText: '已复制汇总' }).waitFor({ timeout: 5000 })
    await e2ePage.locator('[role="status"]', { hasText: '已复制财务对账汇总' }).waitFor({ timeout: 5000 })
    await e2ePage.click('[data-admin-digest-copy]')
    await e2ePage.locator('[data-admin-digest-copy]', { hasText: '已复制周报' }).waitFor({ timeout: 5000 })
    await e2ePage.locator('[role="status"]', { hasText: '已复制脱敏经营周报 Markdown' }).waitFor({ timeout: 5000 })
    await e2ePage.click('[data-admin-snapshot-export]')
    await e2ePage.locator('[role="status"]', { hasText: '已导出零 PII 经营快照 JSON（sakimu-admin-ops-snapshot.json' }).waitFor({ timeout: 5000 })
    await e2ePage.click('[data-admin-export-filtered-csv]')
    await e2ePage.locator('[role="status"]', { hasText: '已导出当前筛选 CSV（1 条' }).waitFor({ timeout: 5000 })
    await e2ePage.click('[data-compare-days="30"]')
    const cmp30Pressed = await e2ePage.locator('[data-compare-days="30"]').getAttribute('aria-pressed')
    const cmp30Text = (await e2ePage.locator('[data-admin-period-compare]').textContent()) || ''
    await e2ePage.click('[data-compare-days="7"]')
    e2ePage.off('request', onFollowUpReq)
    if (
      agingPressedOn !== 'true' ||
      !agingEmptyVisible ||
      agingPressedOff !== 'false' ||
      cmp30Pressed !== 'true' ||
      !cmp30Text.includes('近 30 天 vs 前 30 天') ||
      followUpApiHits !== 0
    ) {
      failures.push(
        `e2e: admin aging / follow-up / reconciliation / period-compare failed (on=${agingPressedOn}, empty=${agingEmptyVisible}, off=${agingPressedOff}, cmp30=${cmp30Pressed}, apiHits=${followUpApiHits})`,
      )
    } else {
      console.log('  ✓ e2e     admin >24h aging + follow-up + reconciliation + 7d/30d period compare (0 API reqs)')
    }
    await e2ePage.selectOption('[data-admin-sort]', 'amount_desc')
    await e2ePage.selectOption('[data-admin-sort]', 'status')
    await e2ePage.selectOption('[data-admin-sort]', 'newest')
    await e2ePage.fill('#admin-order-search', '管理系统')
    await e2ePage.locator(`text=${createdOrderNo}`).first().waitFor({ timeout: 5000 })
    await e2ePage.click(`[data-order-detail="${createdOrderNo}"]`)
    await e2ePage.locator('[role="dialog"]', { hasText: '审计事件时间线' }).waitFor({ timeout: 5000 })
    const lifecycleCount = await e2ePage.locator('[data-order-lifecycle] [data-lifecycle-step]').count()
    const payStepState = await e2ePage.locator('[data-lifecycle-step="payment"]').getAttribute('data-lifecycle-state')
    if (lifecycleCount !== 3 || payStepState !== 'active') {
      failures.push(`e2e: admin order detail lifecycle timeline invalid (steps=${lifecycleCount}, payState=${payStepState})`)
    }
    await e2ePage.click(`[data-drawer-copy-order-no="${createdOrderNo}"]`)
    await e2ePage.locator(`[data-drawer-copy-order-no="${createdOrderNo}"]`, { hasText: '已复制单号' }).waitFor({ timeout: 5000 })
    await e2ePage.keyboard.press('Escape')
    await e2ePage.locator('[role="dialog"]').waitFor({ state: 'detached', timeout: 5000 })
    await e2ePage.fill('#admin-order-search', '')
    await e2ePage.click('[data-admin-status="PAID"]')
    await e2ePage.locator('text=还没有订单').waitFor({ timeout: 5000 })
    await e2ePage.click('[data-admin-status=""]')
    await e2ePage.locator(`text=${createdOrderNo}`).first().waitFor({ timeout: 5000 })
    await e2ePage.selectOption('select[aria-label="按订单状态筛选"]', 'PAID')
    await e2ePage.locator('text=还没有订单').waitFor({ timeout: 5000 })
    await e2ePage.selectOption('select[aria-label="按订单状态筛选"]', '')
    await e2ePage.locator(`text=${createdOrderNo}`).first().waitFor({ timeout: 5000 })
    await e2ePage.locator('button:has-text("退出")').click()
    await e2ePage.locator('#admin-token').waitFor({ timeout: 5000 })
    const loggedOutSession = await e2ePage.evaluate(() => sessionStorage.getItem('sakimu.admin.token'))
    if (loggedOutSession !== null) failures.push('e2e: admin logout did not clear sessionStorage')

    const e2eCsp = await e2ePage.evaluate(() => globalThis.__cspViolations || [])
    if (e2eCsp.length) failures.push(`e2e: csp=${JSON.stringify(e2eCsp)}`)
    if (e2ePageErrs.length) failures.push(`e2e: pageerr=${e2ePageErrs.join('; ')}`)
    console.log('  ✓ e2e     admin auth (blank/401/login/filter/logout) + skip-link')
    await e2eContext.close()

    // 移动端交互 E2E：390x844 下单 -> /pay 零横向溢出 + 非法订单号拦截
    const mobCtx = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const mobPage = await mobCtx.newPage()
    const mobPageErrs = []
    await mobPage.addInitScript(() => {
      globalThis.__cspViolations = []
      document.addEventListener('securitypolicyviolation', (e) => {
        globalThis.__cspViolations.push({ directive: e.violatedDirective, blocked: e.blockedURI })
      })
    })
    mobPage.on('pageerror', (e) => mobPageErrs.push(String(e)))

    await mobPage.goto(`${origin}/`, { waitUntil: 'networkidle' })
    await mobPage.click('[data-estimator-type="ai-agent"]')
    await mobPage.click('[data-estimator-module="ai-rag"]')
    await mobPage.click('[data-estimator-apply]')
    const mobType = await mobPage.locator('#deposit-type').inputValue()
    const mobRemark = await mobPage.locator('#deposit-remark').inputValue()
    const mobEstOvf = await mobPage.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth))
    if (mobType !== 'AI 应用' || !mobRemark.startsWith('[估算]') || mobEstOvf > 0) {
      failures.push(`e2e mobile estimator failed: type=${mobType} remark=${mobRemark} ovf=${mobEstOvf}`)
    }
    await mobPage.fill('#deposit-name', '移动客户')
    await mobPage.fill('#deposit-contact', '13900008888')
    await mobPage.click('button[aria-label="同意预定须知"]')
    await mobPage.click('#deposit button[type="submit"]')
    await mobPage.waitForURL(/\/pay\?no=SM/, { timeout: 10_000 })
    const mobOrderNo = new URL(mobPage.url()).searchParams.get('no') || ''
    await mobPage.locator(`text=${mobOrderNo}`).first().waitFor({ timeout: 5000 })
    const mobPayOvf = await mobPage.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth))
    if (mobPayOvf > 0) failures.push(`e2e mobile /pay overflow: ${mobPayOvf}px`)

    await mobPage.goto(`${origin}/pay?no=${'X'.repeat(160)}`, { waitUntil: 'networkidle' })
    const invalidPayAlert = await mobPage.locator('[role="alert"]').textContent()
    if (!invalidPayAlert?.includes('格式不正确')) {
      failures.push(`e2e invalid /pay?no alert missing: ${invalidPayAlert}`)
    }
    const mobCsp = await mobPage.evaluate(() => globalThis.__cspViolations || [])
    if (mobCsp.length) failures.push(`e2e mobile csp=${JSON.stringify(mobCsp)}`)
    if (mobPageErrs.length) failures.push(`e2e mobile pageerr=${mobPageErrs.join('; ')}`)
    console.log(`  ✓ e2e     mobile checkout -> /pay (${mobOrderNo}, ovfX=0) + invalid-order guard`)
    await mobCtx.close()
  } finally {
    await browser.close()
  }

  return { checks, failures }
}

async function runWithPythonPlaywright(origin) {
  const pyScript = `
import json, sys
from playwright.sync_api import sync_playwright

origin = sys.argv[1]
routes = json.loads(sys.argv[2])
admin_token = sys.argv[3]
failures = []
checks = 0

with sync_playwright() as p:
    browser = p.chromium.launch()
    for vp_name, w, h in [("desktop", 1440, 900), ("mobile", 390, 844)]:
        context = browser.new_context(viewport={"width": w, "height": h})
        for spec in routes:
            route = spec["path"]
            page = context.new_page()
            console_errs, page_errs, bad_assets = [], [], []
            page.add_init_script("window.__cspViolations=[];document.addEventListener('securitypolicyviolation',e=>window.__cspViolations.push({d:e.violatedDirective,b:e.blockedURI}));")
            page.on("console", lambda m: console_errs.append(m.text) if m.type == "error" else None)
            page.on("pageerror", lambda e: page_errs.append(str(e)))
            page.on("response", lambda r: bad_assets.append(f"{r.status} {r.url}") if "/assets/" in r.url and r.status >= 400 else None)

            resp = page.goto(f"{origin}{route}", wait_until="networkidle")
            page.wait_for_timeout(120)
            hdrs = resp.headers if resp else {}
            info = page.evaluate("""() => {
              const ovfX = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
              const h1Count = document.querySelectorAll('h1').length;
              const main = document.querySelector('main');
              const headerInMain = main ? Boolean(main.querySelector('header')) : false;
              const footerInMain = main ? Boolean(main.querySelector('footer')) : false;
              const skipLink = Boolean(document.querySelector('a.skip-link[href="#main-content"]'));
              const mainHasId = Boolean(document.querySelector('main#main-content'));
              const badBlank = [...document.querySelectorAll('a[target="_blank"]')].filter((a) => {
                const rel = (a.getAttribute('rel') || '').toLowerCase();
                return !(rel.includes('noopener') && rel.includes('noreferrer'));
              }).length;
              const imgs = [...document.querySelectorAll('img')].map((img) => ({
                src: img.getAttribute('src') || '',
                alt: img.getAttribute('alt') || '',
                wAttr: img.getAttribute('width'),
                hAttr: img.getAttribute('height'),
                complete: img.complete,
                natW: img.naturalWidth,
              }));
              const unlabeledControls = [...document.querySelectorAll('input:not([type="hidden"]), textarea, select')].filter((el) => {
                if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) return false;
                if (el.closest('label')?.textContent?.trim()) return false;
                const id = el.getAttribute('id');
                return !(id && document.querySelector('label[for="' + CSS.escape(id) + '"]'));
              }).length;
              const untypedButtons = [...document.querySelectorAll('button')].filter((b) => !b.getAttribute('type')).length;
              const robots = document.querySelector('meta[name="robots"]')?.getAttribute('content') || '';
              const canonical = document.querySelector('link[rel="canonical"]')?.getAttribute('href') || '';
              const ogUrl = document.querySelector('meta[property="og:url"]')?.getAttribute('content') || '';
              return { ovfX, h1Count, hasMain: Boolean(main), headerInMain, footerInMain, skipLink, mainHasId, badBlank, imgs, unlabeledControls, untypedButtons, robots, canonical, ogUrl, cspViolations: window.__cspViolations || [] };
            }""")

            if vp_name == "mobile" and route == "/":
                btn = page.locator('button[aria-controls="mobile-nav-menu"]')
                if btn.get_attribute("aria-expanded") != "false":
                    failures.append("mobile nav initial aria-expanded != false")
                btn.click()
                if btn.get_attribute("aria-expanded") != "true":
                    failures.append("mobile nav open aria-expanded != true")
                page.keyboard.press("Escape")
                if btn.get_attribute("aria-expanded") != "false":
                    failures.append("mobile nav Escape did not close")
            if vp_name == "desktop" and route == "/":
                page.locator('#deposit button[type="submit"]').click()
                txt = page.locator('#deposit [role="alert"]').text_content() or ""
                if "称呼" not in txt:
                    failures.append(f"deposit empty validation missing: {txt}")
                page.fill("#faq-search", "NDA")
                faq_match = page.locator("[data-faq-item]").count()
                faq_st = page.locator("[data-faq-status]").text_content() or ""
                page.fill("#faq-search", "zzzzfaqnomatch")
                faq_empty = page.locator("[data-faq-item]").count()
                page.click("[data-faq-reset]")
                faq_rest = page.locator("[data-faq-item]").count()
                if faq_match != 1 or "命中 1 / 5" not in faq_st or faq_empty != 0 or faq_rest != 5:
                    failures.append(f"home FAQ search/reset failed (match={faq_match}, status={faq_st}, empty={faq_empty}, restored={faq_rest})")
            if vp_name == "desktop" and route == "/deposit/admin":
                page.locator('form button[type="submit"]').click()
                txt = page.locator('form [role="alert"]').text_content() or ""
                if "口令" not in txt:
                    failures.append(f"admin login blank-token alert missing: {txt}")
            if vp_name == "desktop" and route == "/pay":
                txt = page.locator('[role="alert"]').text_content() or ""
                if "订单号" not in txt:
                    failures.append(f"/pay missing-order alert missing: {txt}")
            if vp_name == "desktop" and route == "/contact":
                if page.locator('button[type="button"][aria-live="polite"]').count() < 1:
                    failures.append('/contact copy button missing aria-live="polite"')
            if route == "/contact":
                init_score = page.locator("[data-brief-readiness]").get_attribute("data-readiness-score")
                page.click('[data-brief-type="管理系统"]')
                page.fill("#brief-goal", "内部审批与监控告警中台")
                mid_score = page.locator("[data-brief-readiness]").get_attribute("data-readiness-score")
                page.fill("#brief-goal", "内部审批与监控告警中台，需要多角色权限隔离与定时审计巡检看板")
                page.fill("#brief-contact", "client@sakimu.cn")
                full_score = page.locator("[data-brief-readiness]").get_attribute("data-readiness-score")
                full_level = page.locator("[data-brief-readiness]").get_attribute("data-readiness-level")
                prev_txt = page.locator("[data-brief-preview]").text_content() or ""
                est_href = page.locator("[data-brief-to-estimator]").get_attribute("href") or ""
                page.click("[data-brief-copy]")
                brief_st = page.locator("[data-brief-status]").text_content() or ""
                page.click("[data-brief-download]")
                brief_dl = page.locator("[data-brief-status]").text_content() or ""
                sla_txt = page.locator("[data-brief-sla-checklist]").text_content() or ""
                pbtn_cnt = page.locator("[data-brief-print]").count()
                page.emulate_media(media="print")
                c_print_ok = page.evaluate("""() => {
                  const hdr = document.querySelector('header');
                  const ftr = document.querySelector('footer');
                  const btn = document.querySelector('[data-brief-print]');
                  const readiness = document.querySelector('[data-brief-readiness]');
                  const sla = document.querySelector('[data-brief-sla-checklist]');
                  return (!hdr || getComputedStyle(hdr).display === 'none') && (!ftr || getComputedStyle(ftr).display === 'none') && Boolean(btn && getComputedStyle(btn.parentElement || btn).display === 'none') && Boolean(readiness && getComputedStyle(readiness).display === 'none') && Boolean(sla && getComputedStyle(sla).display !== 'none');
                }""")
                page.emulate_media(media="screen")
                if init_score != "45" or mid_score != "60" or full_score != "100" or full_level != "高质量需求" or "项目类型：管理系统" not in prev_txt or "内部审批与监控告警中台" not in prev_txt or "est_type=admin-ops" not in est_href or "已复制" not in brief_st or "sakimu-project-brief.md" not in brief_dl or "交付确认清单" not in sla_txt or pbtn_cnt != 1 or not c_print_ok:
                    failures.append(f"{vp_name} /contact brief builder or readiness/print SLA failed (scores={init_score}->{mid_score}->{full_score}/{full_level}, href={est_href}, status={brief_st}, dl={brief_dl}, printOk={c_print_ok})")
            if route == "/services":
                if page.locator("[data-compare-row]").count() != 4:
                    failures.append(f"{vp_name} /services comparison matrix did not render 4 rows")
                page.click('[data-compare-pkg="admin-ops"]')
                if page.locator('[data-compare-pkg="admin-ops"]').get_attribute("aria-pressed") != "true" or page.locator('[data-compare-row="admin-ops"]').get_attribute("data-highlighted") != "true":
                    failures.append(f"{vp_name} /services comparison highlight toggle failed")
                page.click("[data-services-copy-matrix]")
                mat_st = page.locator("[data-services-copy-status]").text_content() or ""
                if "已复制 4 档服务方案对比清单" not in mat_st:
                    failures.append(f"{vp_name} /services matrix copy failed (status={mat_st})")
                page.click('[data-sla-category="源码与运维"]')
                sla_cat = page.locator('[data-sla-item]').count()
                page.click('[data-sla-category="全部"]')
                page.fill('[data-sla-search]', 'NDA')
                sla_srch = page.locator('[data-sla-item]').count()
                page.click('[data-sla-reset]')
                sla_rest = page.locator('[data-sla-item]').count()
                if sla_cat != 2 or sla_srch != 1 or sla_rest != 8:
                    failures.append(f"{vp_name} /services SLA matrix filter failed (cat={sla_cat}, search={sla_srch}, restored={sla_rest})")
                tl_stages = page.locator('[data-delivery-timeline-section] [data-timeline-stage]').count()
                page.click('[data-timeline-tier="admin-ops"]')
                tl_pressed = page.locator('[data-timeline-tier="admin-ops"]').get_attribute("aria-pressed")
                tl_admin_sum = page.locator('[data-timeline-summary]').text_content() or ""
                page.click('[data-timeline-tier="ai-agent"]')
                tl_ai_sum = page.locator('[data-timeline-summary]').text_content() or ""
                if tl_stages != 4 or tl_pressed != "true" or "22 工作日" not in tl_admin_sum or "18 工作日" not in tl_ai_sum:
                    failures.append(f"{vp_name} /services delivery timeline toggle failed (stages={tl_stages}, pressed={tl_pressed}, adminOps={tl_admin_sum}, ai={tl_ai_sum})")
                page.select_option('[data-services-compare-select-a]', 'web-fullstack')
                page.select_option('[data-services-compare-select-b]', 'admin-ops')
                cmp_p = (page.locator('[data-compare-price-delta]').text_content() or "").strip()
                cmp_d = (page.locator('[data-compare-days-delta]').text_content() or "").strip()
                page.click('[data-services-compare-copy]')
                cmp_st = page.locator('[data-services-compare-status]').text_content() or ""
                page.emulate_media(media="print")
                svc_print_ok = page.evaluate("""() => {
                  const copyBtn = document.querySelector('[data-services-compare-copy]');
                  const printBtn = document.querySelector('[data-services-compare-print]');
                  const card = document.querySelector('[data-services-compare]');
                  return Boolean(copyBtn && getComputedStyle(copyBtn).display === 'none') && Boolean(printBtn && getComputedStyle(printBtn).display === 'none') && Boolean(card && getComputedStyle(card).display !== 'none');
                }""")
                page.emulate_media(media="screen")
                if cmp_p != "+¥8,500" or cmp_d != "+12 工作日" or "已复制" not in cmp_st or not svc_print_ok:
                    failures.append(f"{vp_name} /services 2-package diff/copy/print failed (price={cmp_p}, days={cmp_d}, status={cmp_st}, printOk={svc_print_ok})")
            if route == "/cases":
                page.click('[data-case-kind="AI 应用"]')
                if page.locator("[data-case-card]").count() != 1:
                    failures.append(f"{vp_name} /cases kind filter did not narrow to 1 card")
                page.click('[data-case-kind=""]')
                page.click('[data-case-tech="RAG"]')
                if page.locator("[data-case-card]").count() != 1 or page.locator('[data-case-tech="RAG"]').get_attribute("aria-pressed") != "true":
                    failures.append(f"{vp_name} /cases tech-stack filter did not narrow to 1 card for RAG")
                page.click('[data-case-tech=""]')
                if page.locator("[data-case-card]").count() != 3:
                    failures.append(f"{vp_name} /cases tech-stack clear did not restore 3 cards")
                page.fill("#cases-search", "KV")
                if page.locator("[data-case-card]").count() != 1:
                    failures.append(f"{vp_name} /cases search filter did not narrow to 1 card for KV")
                page.fill("#cases-search", "zzzznomatch999")
                if page.locator("[data-case-card]").count() != 0:
                    failures.append(f"{vp_name} /cases unmatched search should show 0 cards")
                page.click("[data-cases-empty-reset]")
                if page.locator("[data-case-card]").count() != 3:
                    failures.append(f"{vp_name} /cases empty-state reset did not restore 3 cards")
                page.click('[data-case-detail="ai-rag-demo"]')
                page.locator('[data-case-dialog]', has_text="技术架构要点").wait_for(timeout=5000)
                page.keyboard.press("Escape")
                page.locator('[data-case-dialog]').wait_for(state="detached", timeout=5000)
                page.click('[data-case-compare-toggle="studio-site"]')
                page.click('[data-case-compare-toggle="ai-rag-demo"]')
                cmp_rows = page.locator('[data-case-compare-table] [data-case-compare-row]').count()
                cmp_href = page.locator('[data-case-compare-cta]').get_attribute("href") or ""
                cmp_ovf = page.evaluate("() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth)")
                page.click('[data-case-compare-clear]')
                cmp_gone = page.locator('[data-case-compare-panel]').count() == 0
                if cmp_rows != 5 or not cmp_href.startswith("/contact?brief_type=") or cmp_ovf > 0 or not cmp_gone:
                    failures.append(f"{vp_name} /cases compare workbench failed (rows={cmp_rows}, href={cmp_href}, ovf={cmp_ovf}, cleared={cmp_gone})")

            checks += 1
            errs = []
            if not hdrs.get("content-security-policy"): errs.append("missing_csp_header")
            if info["cspViolations"]: errs.append(f"csp={info['cspViolations']}")
            if console_errs: errs.append(f"console={console_errs}")
            if page_errs: errs.append(f"pageerr={page_errs}")
            if bad_assets: errs.append(f"badAssets={bad_assets}")
            if info["ovfX"] > 0: errs.append(f"ovfX={info['ovfX']}")
            if info["h1Count"] != 1: errs.append(f"h1={info['h1Count']}")
            if not info["hasMain"] or info["headerInMain"] or info["footerInMain"]: errs.append("bad_landmarks")
            if spec["hasShell"] and (not info["skipLink"] or not info["mainHasId"]): errs.append("missing_skip_or_main_id")
            if info["badBlank"] > 0: errs.append(f"badBlank={info['badBlank']}")
            if info["unlabeledControls"] > 0: errs.append(f"unlabeledControls={info['unlabeledControls']}")
            if info["untypedButtons"] > 0: errs.append(f"untypedButtons={info['untypedButtons']}")
            for im in info["imgs"]:
                if not im["alt"] or not im["wAttr"] or not im["hAttr"] or not im["complete"] or im["natW"] <= 0:
                    errs.append(f"img_issue={im}")
                if route != "/" and "logo-transparent.webp" in im["src"]:
                    errs.append(f"heavy_logo={im['src']}")
            if spec["expectNoIndex"]:
                if "noindex" not in info["robots"]: errs.append(f"meta_robots={info['robots']}")
                if info["canonical"]: errs.append(f"noindex_canonical={info['canonical']}")
                if "noindex" not in hdrs.get("x-robots-tag", ""): errs.append(f"hdr_robots={hdrs.get('x-robots-tag')}")
                if hdrs.get("cache-control", "") != "no-store": errs.append(f"hdr_cache={hdrs.get('cache-control')}")
            else:
                expected_url = f"https://sakimu.cn{route}"
                if info["canonical"] != expected_url: errs.append(f"canonical={info['canonical']}!=={expected_url}")
                if info["ogUrl"] != expected_url: errs.append(f"og_url={info['ogUrl']}!=={expected_url}")
            if errs:
                failures.append(f"{vp_name} {route}: {', '.join(errs)}")
            else:
                print(f"  ✓ {vp_name:7s} {route:16s} CSP=OK ovfX=0 h1=1 imgs={len(info['imgs'])}")
            page.close()
        context.close()

    e2e_ctx = browser.new_context(viewport={"width": 1440, "height": 900})
    e2e_page = e2e_ctx.new_page()
    e2e_page_errs = []
    e2e_page.add_init_script("window.__cspViolations=[];document.addEventListener('securitypolicyviolation',e=>window.__cspViolations.push({d:e.violatedDirective,b:e.blockedURI}));")
    e2e_page.on("pageerror", lambda e: e2e_page_errs.append(str(e)))

    e2e_page.goto(f"{origin}/services", wait_until="networkidle")
    deep_api_hits = []
    on_deep_req = lambda req: deep_api_hits.append(req.url) if ("/api/" in req.url and "/api/deposit/config" not in req.url) else None
    e2e_page.on("request", on_deep_req)
    e2e_page.click('[data-service-estimate="ai-agent"]')
    e2e_page.wait_for_url("**/?est_type=ai-agent*#estimator", timeout=5000)
    e2e_page.locator('[data-estimator-type="ai-agent"][aria-pressed="true"]').wait_for(timeout=5000)
    rag_pre = e2e_page.locator('[data-estimator-module="ai-rag"]').get_attribute("aria-pressed")
    e2e_page.remove_listener("request", on_deep_req)
    if deep_api_hits or rag_pre != "true":
        failures.append(f"e2e: /services -> estimator deep-link failed (apiHits={len(deep_api_hits)}, rag={rag_pre})")
    else:
        print("  ✓ e2e     /services comparison -> estimator deep-link (0 API reqs)")

    e2e_page.goto(f"{origin}/services", wait_until="networkidle")
    e2e_page.click('[data-timeline-tier="ai-agent"]')
    tl_contact_hits = []
    on_tl_req = lambda req: tl_contact_hits.append(req.url) if ("/api/" in req.url and "/api/deposit/config" not in req.url) else None
    e2e_page.on("request", on_tl_req)
    e2e_page.click('[data-timeline-to-contact="ai-agent"]')
    e2e_page.wait_for_url("**/contact?brief_type=*#brief-builder", timeout=5000)
    e2e_page.locator('[data-brief-prefilled]').wait_for(timeout=5000)
    c_tl_tier = e2e_page.locator('[data-contact-timeline-preview]').get_attribute("data-contact-timeline-preview")
    c_tl_stages = e2e_page.locator('[data-contact-timeline-stage]').count()
    e2e_page.remove_listener("request", on_tl_req)
    if tl_contact_hits or c_tl_tier != "ai-agent" or c_tl_stages != 4:
        failures.append(f"e2e: /services timeline -> /contact preview failed (apiHits={len(tl_contact_hits)}, tier={c_tl_tier}, stages={c_tl_stages})")
    else:
        print("  ✓ e2e     /services timeline CTA -> /contact 4-stage preview (0 API reqs)")

    e2e_page.goto(f"{origin}/cases", wait_until="networkidle")
    case_deep_hits = []
    on_case_deep_req = lambda req: case_deep_hits.append(req.url) if ("/api/" in req.url and "/api/deposit/config" not in req.url) else None
    e2e_page.on("request", on_case_deep_req)
    e2e_page.click('[data-case-copy-spec="studio-site"]')
    e2e_page.locator('[data-case-compare-status]', has_text="已复制「咲梦工作室官网」交付规格书 Markdown").wait_for(timeout=5000)
    e2e_page.click('[data-case-compare-toggle="studio-site"]')
    e2e_page.click('[data-case-compare-toggle="payment-admin"]')
    e2e_page.click('[data-case-compare-copy]')
    e2e_page.locator('[data-case-compare-status]', has_text="已复制双案例横向对比简报 Markdown").wait_for(timeout=5000)
    e2e_page.emulate_media(media="print")
    cases_print_disp = e2e_page.evaluate("() => { const el = document.querySelector('[data-cases-print]'); return el ? getComputedStyle(el).display : 'missing'; }")
    e2e_page.emulate_media(media="screen")
    if cases_print_disp != "none":
        failures.append(f"e2e: /cases print button did not hide under @media print (disp={cases_print_disp})")
    e2e_page.click('[data-case-compare-clear]')
    e2e_page.click('[data-case-detail="payment-admin"]')
    e2e_page.locator('[data-case-dialog]', has_text="标准交付清单").wait_for(timeout=5000)
    e2e_page.click('[data-case-to-brief="payment-admin"]')
    e2e_page.wait_for_url("**/contact?brief_type=*#brief-builder", timeout=5000)
    e2e_page.locator('[data-brief-prefilled]').wait_for(timeout=5000)
    pre_btn = e2e_page.locator('[data-brief-type="管理系统"]').get_attribute("aria-pressed")
    pre_prev = e2e_page.locator('[data-brief-preview]').text_content() or ""
    e2e_page.remove_listener("request", on_case_deep_req)
    if case_deep_hits or pre_btn != "true" or "在线支付与订单后台样例" not in pre_prev:
        failures.append(f"e2e: /cases -> /contact brief deep-link failed (apiHits={len(case_deep_hits)}, pressed={pre_btn})")
    else:
        print("  ✓ e2e     /cases detail drawer -> /contact prefilled brief (0 API reqs)")

    e2e_page.goto(f"{origin}/", wait_until="networkidle")
    e2e_page.keyboard.press("Tab")
    if not e2e_page.evaluate('''() => Boolean(document.activeElement?.matches?.('a.skip-link[href="#main-content"]'))'''):
        failures.append("e2e: Tab did not focus skip-link on /")

    est_net_hits = []
    on_est_req = lambda req: est_net_hits.append(req.url)
    e2e_page.on("request", on_est_req)
    before_budget = (e2e_page.locator('[data-estimator-budget]').text_content() or "").strip()
    milestone_cnt = e2e_page.locator('[data-estimator-milestones] [data-milestone-stage]').count()
    e2e_page.click('[data-estimator-type="admin-ops"]')
    e2e_page.click('[data-estimator-module="payment"]')
    e2e_page.click('[data-estimator-module="ops-deploy"]')
    e2e_page.click('[data-estimator-urgency="fast"]')
    after_budget = (e2e_page.locator('[data-estimator-budget]').text_content() or "").strip()
    est_brief_href = e2e_page.locator('[data-estimator-to-brief]').get_attribute("href") or ""
    e2e_page.click('[data-estimator-apply]')
    e2e_page.remove_listener("request", on_est_req)
    pre_type = e2e_page.locator('#deposit-type').input_value()
    pre_remark = e2e_page.locator('#deposit-remark').input_value()
    if est_net_hits or milestone_cnt != 3 or before_budget == after_budget or not est_brief_href.startswith("/contact?brief_type=") or pre_type != "管理系统" or not pre_remark.startswith("[估算]"):
        failures.append(f"e2e: estimator apply/milestones failed (net={len(est_net_hits)}, stages={milestone_cnt}, before={before_budget}, after={after_budget}, briefHref={est_brief_href}, type={pre_type}, remark={pre_remark})")
    else:
        print(f"  ✓ e2e     scope estimator 3-stage milestones -> deposit form ({pre_type}, {after_budget}, 0 net reqs)")

    e2e_page.fill("#deposit-name", "E2E 验收客户")
    e2e_page.fill("#deposit-contact", "13800009999")
    e2e_page.click('button[aria-label="同意预定须知"]')
    e2e_page.click('#deposit button[type="submit"]')
    e2e_page.wait_for_url("**/pay?no=SM*", timeout=10000)
    from urllib.parse import urlparse, parse_qs
    created_no = parse_qs(urlparse(e2e_page.url).query).get("no", [""])[0]
    if not created_no.startswith("SM"):
        failures.append(f"e2e: deposit checkout did not navigate to /pay?no=SM...: {e2e_page.url}")
    else:
        e2e_page.locator(f"text={created_no}").first.wait_for(timeout=5000)
        print(f"  ✓ e2e     checkout -> /pay ({created_no})")
        e2e_page.goto(f"{origin}/deposit/result?out_trade_no={created_no}", wait_until="networkidle")
        e2e_page.locator("[data-receipt-copy]").wait_for(timeout=5000)
        receipt_api_hits = []
        on_rec_req = lambda req: receipt_api_hits.append(req.url) if "/api/" in req.url else None
        e2e_page.on("request", on_rec_req)
        e2e_page.click("[data-receipt-copy]")
        rec_status = e2e_page.locator("[data-receipt-status]").text_content() or ""
        e2e_page.remove_listener("request", on_rec_req)
        e2e_page.emulate_media(media="print")
        rec_print_disp = e2e_page.evaluate("() => { const el = document.querySelector('[data-receipt-actions]'); return el ? getComputedStyle(el).display : 'missing'; }")
        e2e_page.emulate_media(media="screen")
        if receipt_api_hits or "已复制" not in rec_status or rec_print_disp != "none":
            failures.append(f"e2e: /deposit/result receipt copy/print failed (apiHits={len(receipt_api_hits)}, status={rec_status}, printDisplay={rec_print_disp})")
        else:
            print("  ✓ e2e     /deposit/result receipt copy + @media print hide (0 API reqs)")

    e2e_page.goto(f"{origin}/", wait_until="networkidle")
    e2e_page.click('[data-estimator-type="admin-ops"]')
    est_brief_hits = []
    on_est_brief_req = lambda req: est_brief_hits.append(req.url) if ("/api/" in req.url and "/api/deposit/config" not in req.url) else None
    e2e_page.on("request", on_est_brief_req)
    e2e_page.click('[data-estimator-to-brief]')
    e2e_page.wait_for_url("**/contact?brief_type=*#brief-builder", timeout=5000)
    e2e_page.locator('[data-brief-prefilled]').wait_for(timeout=5000)
    eb_btn = e2e_page.locator('[data-brief-type="管理系统"]').get_attribute("aria-pressed")
    eb_prev = e2e_page.locator('[data-brief-preview]').text_content() or ""
    e2e_page.remove_listener("request", on_est_brief_req)
    if est_brief_hits or eb_btn != "true" or "[估算]" not in eb_prev:
        failures.append(f"e2e: estimator -> /contact brief link failed (apiHits={len(est_brief_hits)}, pressed={eb_btn})")
    else:
        print("  ✓ e2e     scope estimator -> /contact prefilled brief (0 API reqs)")

    e2e_page.goto(f"{origin}/contact", wait_until="networkidle")
    e2e_page.click('[data-brief-type="小程序"]')
    e2e_page.fill("#brief-goal", "离线草稿刷新恢复验收")
    e2e_page.locator('[data-brief-draft-notice="saved"]').wait_for(timeout=5000)
    e2e_page.reload(wait_until="networkidle")
    e2e_page.locator('[data-brief-draft-notice="restored"]').wait_for(timeout=5000)
    restored_goal = e2e_page.locator("#brief-goal").input_value()
    restored_pressed = e2e_page.locator('[data-brief-type="小程序"]').get_attribute("aria-pressed")
    e2e_page.emulate_media(media="print")
    draft_clear_print = e2e_page.evaluate("() => { const el = document.querySelector('[data-brief-draft-clear]'); return el ? getComputedStyle(el).display : 'missing'; }")
    e2e_page.emulate_media(media="screen")
    e2e_page.click('[data-brief-draft-clear]')
    cleared_goal = e2e_page.locator("#brief-goal").input_value()
    cleared_raw = e2e_page.evaluate("() => localStorage.getItem('sakimu.contact.briefDraft.v1')")
    if restored_goal != "离线草稿刷新恢复验收" or restored_pressed != "true" or draft_clear_print != "none" or cleared_goal != "" or cleared_raw is not None:
        failures.append(f"e2e: /contact local brief draft save/restore/clear failed (goal={restored_goal}, pressed={restored_pressed}, print={draft_clear_print}, cleared={cleared_raw})")
    else:
        print("  ✓ e2e     /contact local brief draft save/restore/clear + @media print hide")

    e2e_page.goto(f"{origin}/deposit/admin", wait_until="networkidle")
    e2e_page.click('form button[type="submit"]')
    blank_alert = e2e_page.locator('#admin-login-error[role="alert"]').text_content() or ""
    invalid_attr = e2e_page.locator("#admin-token").get_attribute("aria-invalid")
    if "口令" not in blank_alert or invalid_attr != "true":
        failures.append(f"e2e: admin blank validation failed (alert={blank_alert}, aria-invalid={invalid_attr})")

    e2e_page.fill("#admin-token", "wrong-admin-token-401")
    e2e_page.click('form button[type="submit"]')
    e2e_page.locator('#admin-login-error[role="alert"]').wait_for(timeout=5000)
    bad_cred = e2e_page.locator('#admin-login-error[role="alert"]').text_content() or ""
    cleared = e2e_page.evaluate("() => sessionStorage.getItem('sakimu.admin.token')")
    if "失效" not in bad_cred or cleared is not None:
        failures.append(f"e2e: admin invalid-token flow failed (alert={bad_cred}, session={cleared})")

    e2e_page.fill("#admin-token", admin_token)
    e2e_page.click('form button[type="submit"]')
    e2e_page.locator(f"text={created_no}").first.wait_for(timeout=5000)
    kpi_txt = e2e_page.locator('[aria-label="订单转化概览"]').text_content() or ""
    if "支付转化率" not in kpi_txt or "已收定金 (CNY)" not in kpi_txt:
        failures.append(f"e2e: admin conversion KPI cards missing: {kpi_txt}")
    net_txt = e2e_page.locator('[data-admin-net-metrics]').text_content() or ""
    if "净实收" not in net_txt or "平均客单价 AOV" not in net_txt or "退款率" not in net_txt:
        failures.append(f"e2e: admin net/AOV/refund metrics missing: {net_txt}")
    anom_st = e2e_page.locator('[data-admin-anomaly-banner]').get_attribute("data-anomaly-status")
    anom_txt = e2e_page.locator('[data-admin-anomaly-banner]').text_content() or ""
    if anom_st != "healthy" or "经营健康" not in anom_txt:
        failures.append(f"e2e: admin anomaly banner unexpected: status={anom_st} text={anom_txt}")
    rec_grade = e2e_page.locator('[data-admin-reconciliation-scorecard]').get_attribute("data-reconciliation-grade")
    rec_txt = e2e_page.locator('[data-admin-reconciliation-scorecard]').text_content() or ""
    if not rec_grade or "资金对账健康评分卡" not in rec_txt or "应收待付" not in rec_txt:
        failures.append(f"e2e: admin reconciliation scorecard missing (grade={rec_grade}): {rec_txt}")
    bn_st = e2e_page.locator('[data-admin-lifecycle-bottleneck]').get_attribute("data-bottleneck-status")
    bn_dom = e2e_page.locator('[data-admin-lifecycle-bottleneck]').get_attribute("data-dominant-leakage")
    bn_txt = e2e_page.locator('[data-admin-lifecycle-bottleneck]').text_content() or ""
    bn_pkg = e2e_page.locator('[data-bottleneck-package="管理系统"]').count()
    if bn_st != "watch" or bn_dom != "none" or "订单生命周期漏损与瓶颈诊断" not in bn_txt or bn_pkg != 1:
        failures.append(f"e2e: admin lifecycle bottleneck panel invalid (status={bn_st}, stage={bn_dom}, pkg={bn_pkg}): {bn_txt}")
    ag_cnt = e2e_page.locator('[data-admin-aging-buckets] [data-aging-bucket]').count()
    wk_cnt = e2e_page.locator('[data-admin-weekly-trend] [data-weekly-bucket]').count()
    u1h_txt = e2e_page.locator('[data-aging-bucket="under_1h"]').text_content() or ""
    if ag_cnt != 4 or wk_cnt != 6 or "1 笔" not in u1h_txt:
        failures.append(f"e2e: admin 4-bucket aging or 6-week trend invalid (aging={ag_cnt}, weeks={wk_cnt}, under1h={u1h_txt})")
    lf_txt = e2e_page.locator('[data-admin-latency-funnel]').text_content() or ""
    tier_cnt = e2e_page.locator('[data-funnel-tier="管理系统"]').count()
    if "中位支付耗时" not in lf_txt or "P95 支付耗时" not in lf_txt or tier_cnt != 1:
        failures.append(f"e2e: admin latency/tier funnel missing (tierRow={tier_cnt}): {lf_txt}")
    brk_txt = e2e_page.locator('[data-admin-type-breakdown]').text_content() or ""
    if "管理系统" not in brk_txt or "订单 1" not in brk_txt:
        failures.append(f"e2e: admin project-type breakdown card missing or stale: {brk_txt}")
    ch_cnt = e2e_page.locator('[data-admin-channel-split] [data-channel-card]').count()
    page_ch_txt = e2e_page.locator('[data-channel-card="page"]').text_content() or ""
    if ch_cnt != 3 or "订单 1" not in page_ch_txt:
        failures.append(f"e2e: admin payment channel split invalid (cards={ch_cnt}, page={page_ch_txt})")
    coh_cnt = e2e_page.locator('[data-admin-customer-cohorts] [data-cohort-card]').count()
    coh_txt = e2e_page.locator('[data-admin-customer-cohorts]').text_content() or ""
    if coh_cnt != 2 or "复购率" not in coh_txt:
        failures.append(f"e2e: admin customer cohorts card invalid (cards={coh_cnt}, text={coh_txt})")
    dp_cnt = e2e_page.locator('[data-admin-daypart-cadence] [data-daypart-card]').count()
    wt_cnt = e2e_page.locator('[data-admin-daypart-cadence] [data-weektype-card]').count()
    dp_txt = e2e_page.locator('[data-admin-daypart-cadence]').text_content() or ""
    if dp_cnt != 4 or wt_cnt != 2 or "高峰时段：" not in dp_txt or "1 单" not in dp_txt:
        failures.append(f"e2e: admin daypart cadence card invalid (dayparts={dp_cnt}, weekTypes={wt_cnt}, text={dp_txt})")
    share_txt = e2e_page.locator('[data-admin-share-banner]').text_content() or ""
    if "100.0%" not in share_txt or "将导出 1 条" not in share_txt:
        failures.append(f"e2e: admin filtered-share banner invalid: {share_txt}")
    with e2e_page.expect_response(lambda r: "/api/admin/orders/export" in r.url and r.request.method == "GET") as resp_info:
        e2e_page.locator('button:has-text("导出 CSV")').click()
    csv_resp = resp_info.value
    csv_hdrs = csv_resp.headers
    if csv_resp.status != 200 or "text/csv" not in csv_hdrs.get("content-type", "") or csv_hdrs.get("cache-control") != "no-store":
        failures.append(f"e2e: admin CSV export response invalid: status={csv_resp.status} headers={csv_hdrs}")
    e2e_page.locator('[role="status"]', has_text="已导出订单 CSV").wait_for(timeout=5000)
    e2e_page.click('[data-admin-window="7d"]')
    win_summary = e2e_page.locator('[data-admin-filtered-summary]').text_content() or ""
    if "小计 ¥" not in win_summary or "筛选结果：1 条" not in win_summary:
        failures.append(f"e2e: admin 7d window summary invalid: {win_summary}")
    e2e_page.click('[data-admin-window="all"]')
    e2e_page.click('[data-admin-aging-toggle]')
    aging_on = e2e_page.locator('[data-admin-aging-toggle]').get_attribute("aria-pressed")
    aging_empty = e2e_page.locator("text=没有匹配当前检索条件的订单").is_visible()
    e2e_page.click('[data-admin-aging-toggle]')
    aging_off = e2e_page.locator('[data-admin-aging-toggle]').get_attribute("aria-pressed")
    fu_api_hits = []
    on_fu_req = lambda req: fu_api_hits.append(req.url) if "/api/" in req.url else None
    e2e_page.on("request", on_fu_req)
    e2e_page.click(f'[data-copy-followup="{created_no}"]')
    e2e_page.locator(f'[data-copy-followup="{created_no}"]', has_text="已复制文案").wait_for(timeout=5000)
    e2e_page.locator('[role="status"]', has_text=f"已复制订单 {created_no} 的待付跟进文案").wait_for(timeout=5000)
    e2e_page.click('[data-admin-copy-reconciliation]')
    e2e_page.locator('[data-admin-copy-reconciliation]', has_text="已复制汇总").wait_for(timeout=5000)
    e2e_page.locator('[role="status"]', has_text="已复制财务对账汇总").wait_for(timeout=5000)
    e2e_page.click('[data-admin-digest-copy]')
    e2e_page.locator('[data-admin-digest-copy]', has_text="已复制周报").wait_for(timeout=5000)
    e2e_page.locator('[role="status"]', has_text="已复制脱敏经营周报 Markdown").wait_for(timeout=5000)
    e2e_page.click('[data-admin-snapshot-export]')
    e2e_page.locator('[role="status"]', has_text="已导出零 PII 经营快照 JSON（sakimu-admin-ops-snapshot.json").wait_for(timeout=5000)
    e2e_page.click('[data-admin-export-filtered-csv]')
    e2e_page.locator('[role="status"]', has_text="已导出当前筛选 CSV（1 条").wait_for(timeout=5000)
    e2e_page.click('[data-compare-days="30"]')
    cmp30_on = e2e_page.locator('[data-compare-days="30"]').get_attribute("aria-pressed")
    cmp30_txt = e2e_page.locator('[data-admin-period-compare]').text_content() or ""
    e2e_page.click('[data-compare-days="7"]')
    e2e_page.remove_listener("request", on_fu_req)
    if aging_on != "true" or not aging_empty or aging_off != "false" or cmp30_on != "true" or "近 30 天 vs 前 30 天" not in cmp30_txt or fu_api_hits:
        failures.append(f"e2e: admin aging / follow-up / reconciliation / period-compare failed (on={aging_on}, empty={aging_empty}, off={aging_off}, cmp30={cmp30_on}, apiHits={len(fu_api_hits)})")
    else:
        print("  ✓ e2e     admin >24h aging + follow-up + reconciliation + 7d/30d period compare (0 API reqs)")
    e2e_page.select_option('[data-admin-sort]', "amount_desc")
    e2e_page.select_option('[data-admin-sort]', "status")
    e2e_page.select_option('[data-admin-sort]', "newest")
    e2e_page.fill("#admin-order-search", "管理系统")
    e2e_page.locator(f"text={created_no}").first.wait_for(timeout=5000)
    e2e_page.click(f'[data-order-detail="{created_no}"]')
    e2e_page.locator('[role="dialog"]', has_text="审计事件时间线").wait_for(timeout=5000)
    lc_cnt = e2e_page.locator('[data-order-lifecycle] [data-lifecycle-step]').count()
    lc_pay = e2e_page.locator('[data-lifecycle-step="payment"]').get_attribute("data-lifecycle-state")
    if lc_cnt != 3 or lc_pay != "active":
        failures.append(f"e2e: admin order detail lifecycle timeline invalid (steps={lc_cnt}, payState={lc_pay})")
    e2e_page.click(f'[data-drawer-copy-order-no="{created_no}"]')
    e2e_page.locator(f'[data-drawer-copy-order-no="{created_no}"]', has_text="已复制单号").wait_for(timeout=5000)
    e2e_page.keyboard.press("Escape")
    e2e_page.locator('[role="dialog"]').wait_for(state="detached", timeout=5000)
    e2e_page.fill("#admin-order-search", "")
    e2e_page.click('[data-admin-status="PAID"]')
    e2e_page.locator("text=还没有订单").wait_for(timeout=5000)
    e2e_page.click('[data-admin-status=""]')
    e2e_page.locator(f"text={created_no}").first.wait_for(timeout=5000)
    e2e_page.select_option('select[aria-label="按订单状态筛选"]', "PAID")
    e2e_page.locator("text=还没有订单").wait_for(timeout=5000)
    e2e_page.select_option('select[aria-label="按订单状态筛选"]', "")
    e2e_page.locator(f"text={created_no}").first.wait_for(timeout=5000)
    e2e_page.locator('button:has-text("退出")').click()
    e2e_page.locator("#admin-token").wait_for(timeout=5000)
    if e2e_page.evaluate("() => sessionStorage.getItem('sakimu.admin.token')") is not None:
        failures.append("e2e: admin logout did not clear sessionStorage")

    e2e_csp = e2e_page.evaluate("() => window.__cspViolations || []")
    if e2e_csp:
        failures.append(f"e2e: csp={e2e_csp}")
    if e2e_page_errs:
        failures.append(f"e2e: pageerr={e2e_page_errs}")
    print("  ✓ e2e     admin auth (blank/401/login/filter/logout) + skip-link")
    e2e_ctx.close()

    mob_ctx = browser.new_context(viewport={"width": 390, "height": 844})
    mob_page = mob_ctx.new_page()
    mob_errs = []
    mob_page.add_init_script("window.__cspViolations=[];document.addEventListener('securitypolicyviolation',e=>window.__cspViolations.push({d:e.violatedDirective,b:e.blockedURI}));")
    mob_page.on("pageerror", lambda e: mob_errs.append(str(e)))
    mob_page.goto(f"{origin}/", wait_until="networkidle")
    mob_page.click('[data-estimator-type="ai-agent"]')
    mob_page.click('[data-estimator-module="ai-rag"]')
    mob_page.click('[data-estimator-apply]')
    mob_type = mob_page.locator("#deposit-type").input_value()
    mob_remark = mob_page.locator("#deposit-remark").input_value()
    mob_est_ovf = mob_page.evaluate("() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth)")
    if mob_type != "AI 应用" or not mob_remark.startswith("[估算]") or mob_est_ovf > 0:
        failures.append(f"e2e mobile estimator failed: type={mob_type} remark={mob_remark} ovf={mob_est_ovf}")
    mob_page.fill("#deposit-name", "移动客户")
    mob_page.fill("#deposit-contact", "13900008888")
    mob_page.click('button[aria-label="同意预定须知"]')
    mob_page.click('#deposit button[type="submit"]')
    mob_page.wait_for_url("**/pay?no=SM*", timeout=10000)
    mob_no = parse_qs(urlparse(mob_page.url).query).get("no", [""])[0]
    mob_page.locator(f"text={mob_no}").first.wait_for(timeout=5000)
    mob_ovf = mob_page.evaluate("() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth)")
    if mob_ovf > 0:
        failures.append(f"e2e mobile /pay overflow: {mob_ovf}px")
    mob_page.goto(f"{origin}/pay?no=" + ("X" * 160), wait_until="networkidle")
    inv_txt = mob_page.locator('[role="alert"]').text_content() or ""
    if "格式不正确" not in inv_txt:
        failures.append(f"e2e invalid /pay?no alert missing: {inv_txt}")
    mob_csp = mob_page.evaluate("() => window.__cspViolations || []")
    if mob_csp:
        failures.append(f"e2e mobile csp={mob_csp}")
    if mob_errs:
        failures.append(f"e2e mobile pageerr={mob_errs}")
    print(f"  ✓ e2e     mobile checkout -> /pay ({mob_no}, ovfX=0) + invalid-order guard")
    mob_ctx.close()
    browser.close()

print(json.dumps({"checks": checks, "failures": failures}))
`

  for (const bin of process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python']) {
    const res = await new Promise((resolveRun) => {
      const child = spawn(bin, ['-', origin, JSON.stringify(ROUTES), ADMIN_TOKEN], { stdio: ['pipe', 'pipe', 'pipe'] })
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString()
      })
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString()
      })
      child.on('error', (error) => resolveRun({ error }))
      child.on('close', (status) => resolveRun({ status, stdout, stderr }))
      child.stdin.end(pyScript)
    })
    if (res.error) continue
    const lines = (res.stdout || '').trim().split(/\r?\n/)
    const jsonLine = lines.pop() || ''
    for (const l of lines) console.log(l)
    if (res.status === 0 && jsonLine.startsWith('{')) {
      return JSON.parse(jsonLine)
    }
    if (res.stderr) console.error(res.stderr.trim())
  }
  throw new Error(
    '未找到 playwright-core（Node）或 playwright（Python）。请安装 playwright-core 或设置 PLAYWRIGHT_CORE_PATH 后重试。',
  )
}

async function main() {
  if (!existsSync(path.join(DIST, 'index.html'))) {
    throw new Error('缺少 dist/index.html，请先执行 npm run build')
  }
  const { server, origin } = await startRuntimeServer()
  try {
    const headerFailures = []
    const assetRes = await fetch(`${origin}/assets/favicon.webp`)
    if (assetRes.status !== 200 || assetRes.headers.get('cache-control') !== 'public, max-age=31536000, immutable') {
      headerFailures.push(`asset header /assets/favicon.webp: status=${assetRes.status} cache=${assetRes.headers.get('cache-control')}`)
    }
    const chromium = await loadNodePlaywright()
    const { checks, failures } = chromium
      ? await runWithNodePlaywright(chromium, origin)
      : await runWithPythonPlaywright(origin)
    const allFailures = [...headerFailures, ...failures]

    if (allFailures.length) {
      console.error(`\nverify:runtime 失败（${allFailures.length} 项）：`)
      for (const f of allFailures) console.error(`  ✗ ${f}`)
      process.exit(1)
    }
    console.log(`\nverify:runtime 全部通过（${checks}/${checks} 路由×视口 + _headers/canonical/CSP/a11y/移动端菜单/Admin与Deposit交互）`)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

main().catch((error) => {
  console.error(error.message || error)
  process.exit(1)
})
