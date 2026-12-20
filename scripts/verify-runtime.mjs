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

async function startRuntimeServer() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const shared = buildAlipayConfig({
    PUBLIC_BASE_URL: 'https://sakimu.cn',
    ALIPAY_ENV: 'prod',
    ALIPAY_APP_ID: '2021000000000000',
    ALIPAY_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
    ALIPAY_PUBLIC_KEY: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    ADMIN_TOKEN: 'verify-runtime-ephemeral-token',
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
          const robots = document.querySelector('meta[name="robots"]')?.getAttribute('content') || ''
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
            robots,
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
        for (const im of info.imgs) {
          if (!im.alt || !im.wAttr || !im.hAttr || !im.complete || im.natW <= 0) errs.push(`img_issue=${JSON.stringify(im)}`)
          if (spec.path !== '/' && im.src.includes('logo-transparent.webp')) errs.push(`heavy_logo=${im.src}`)
        }
        if (spec.expectNoIndex) {
          if (!info.robots.includes('noindex')) errs.push(`meta_robots=${info.robots}`)
          if (!(hdrs['x-robots-tag'] || '').includes('noindex')) errs.push(`hdr_robots=${hdrs['x-robots-tag']}`)
        }

        if (errs.length) failures.push(`${vpName} ${spec.path}: ${errs.join(', ')}`)
        else console.log(`  ✓ ${vpName.padEnd(7)} ${spec.path.padEnd(16)} CSP=OK ovfX=0 h1=1 imgs=${info.imgs.length}`)

        await page.close()
      }
      await context.close()
    }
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
              const robots = document.querySelector('meta[name="robots"]')?.getAttribute('content') || '';
              return { ovfX, h1Count, hasMain: Boolean(main), headerInMain, footerInMain, skipLink, mainHasId, badBlank, imgs, robots, cspViolations: window.__cspViolations || [] };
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
            if vp_name == "desktop" and route == "/deposit/admin":
                page.locator('form button[type="submit"]').click()
                txt = page.locator('form [role="alert"]').text_content() or ""
                if "口令" not in txt:
                    failures.append(f"admin login blank-token alert missing: {txt}")
            if vp_name == "desktop" and route == "/pay":
                txt = page.locator('[role="alert"]').text_content() or ""
                if "订单号" not in txt:
                    failures.append(f"/pay missing-order alert missing: {txt}")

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
            for im in info["imgs"]:
                if not im["alt"] or not im["wAttr"] or not im["hAttr"] or not im["complete"] or im["natW"] <= 0:
                    errs.append(f"img_issue={im}")
                if route != "/" and "logo-transparent.webp" in im["src"]:
                    errs.append(f"heavy_logo={im['src']}")
            if spec["expectNoIndex"]:
                if "noindex" not in info["robots"]: errs.append(f"meta_robots={info['robots']}")
                if "noindex" not in hdrs.get("x-robots-tag", ""): errs.append(f"hdr_robots={hdrs.get('x-robots-tag')}")
            if errs:
                failures.append(f"{vp_name} {route}: {', '.join(errs)}")
            else:
                print(f"  ✓ {vp_name:7s} {route:16s} CSP=OK ovfX=0 h1=1 imgs={len(info['imgs'])}")
            page.close()
        context.close()
    browser.close()

print(json.dumps({"checks": checks, "failures": failures}))
`

  for (const bin of process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python']) {
    const res = await new Promise((resolveRun) => {
      const child = spawn(bin, ['-c', pyScript, origin, JSON.stringify(ROUTES)], { stdio: ['ignore', 'pipe', 'pipe'] })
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
    const chromium = await loadNodePlaywright()
    const { checks, failures } = chromium
      ? await runWithNodePlaywright(chromium, origin)
      : await runWithPythonPlaywright(origin)

    if (failures.length) {
      console.error(`\nverify:runtime 失败（${failures.length} 项）：`)
      for (const f of failures) console.error(`  ✗ ${f}`)
      process.exit(1)
    }
    console.log(`\nverify:runtime 全部通过（${checks}/${checks} 路由×视口 + CSP/a11y/移动端菜单/Admin与Deposit交互）`)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

main().catch((error) => {
  console.error(error.message || error)
  process.exit(1)
})
