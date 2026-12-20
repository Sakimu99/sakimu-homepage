/**
 * 构建产物质量门禁（npm run verify:dist）：
 * 校验 dist/ 静态产物、JS/CSS 体积预算、零开发态 inspectAttr、SEO/安全头一致性，
 * 并通过 Node createApp() 实测响应头契约。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../server/index.mjs'
import { buildAlipayConfig } from '../shared/config.js'
import { createService } from '../shared/service.js'
import { createKvStore } from '../shared/store-kv.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST = path.join(ROOT, 'dist')
const ASSETS = path.join(DIST, 'assets')

const MAX_ENTRY_CSS_BYTES = 60 * 1024
const MAX_ENTRY_JS_BYTES = 380 * 1024
const MAX_LOGO_MARK_BYTES = 12 * 1024

let passed = 0
function check(name, condition, detail = '') {
  if (!condition) {
    throw new Error(`verify:dist 失败 — ${name}${detail ? ` (${detail})` : ''}`)
  }
  passed += 1
  console.log(`  ✓ ${name}`)
}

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

async function main() {
  console.log('\n【1】dist 产物与体积预算')
  const requiredFiles = [
    'index.html',
    '_headers',
    '_routes.json',
    'robots.txt',
    'sitemap.xml',
    'assets/favicon.webp',
    'assets/logo-mark.webp',
    'assets/logo-transparent.webp',
  ]
  for (const rel of requiredFiles) {
    check(`存在 dist/${rel}`, fs.existsSync(path.join(DIST, rel)))
  }

  const assetFiles = fs.readdirSync(ASSETS)
  const entryCss = assetFiles.find((f) => /^index-[^.]+\.css$/.test(f))
  const entryJs = assetFiles.find((f) => /^index-[^.]+\.js$/.test(f))
  check('存在入口 CSS 产物', Boolean(entryCss), entryCss ?? '')
  check('存在入口 JS 产物', Boolean(entryJs), entryJs ?? '')

  const cssBytes = fs.statSync(path.join(ASSETS, entryCss)).size
  const jsBytes = fs.statSync(path.join(ASSETS, entryJs)).size
  const logoMarkBytes = fs.statSync(path.join(ASSETS, 'logo-mark.webp')).size

  check(
    `入口 CSS 体积 <= ${(MAX_ENTRY_CSS_BYTES / 1024).toFixed(0)} KiB`,
    cssBytes <= MAX_ENTRY_CSS_BYTES,
    `${(cssBytes / 1024).toFixed(2)} KiB`,
  )
  check(
    `入口 JS 体积 <= ${(MAX_ENTRY_JS_BYTES / 1024).toFixed(0)} KiB`,
    jsBytes <= MAX_ENTRY_JS_BYTES,
    `${(jsBytes / 1024).toFixed(2)} KiB`,
  )
  check(
    `导航/页脚 logo-mark.webp <= ${(MAX_LOGO_MARK_BYTES / 1024).toFixed(0)} KiB`,
    logoMarkBytes <= MAX_LOGO_MARK_BYTES,
    `${(logoMarkBytes / 1024).toFixed(2)} KiB`,
  )

  // 确保 dev-only inspectAttr 未泄漏进生产包
  const builtJsFiles = assetFiles.filter((f) => f.endsWith('.js'))
  let inspectLeak = ''
  for (const file of builtJsFiles) {
    const text = fs.readFileSync(path.join(ASSETS, file), 'utf8')
    if (text.includes('data-insp-path') || text.includes('kimi-plugin-inspect-react')) {
      inspectLeak = file
      break
    }
  }
  check('生产 JS 不含开发态 inspectAttr 注入', !inspectLeak, inspectLeak)

  console.log('\n【2】SEO 与安全响应头配置')
  const indexHtml = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8')
  const robotsTxt = fs.readFileSync(path.join(DIST, 'robots.txt'), 'utf8')
  const sitemapXml = fs.readFileSync(path.join(DIST, 'sitemap.xml'), 'utf8')
  const headersTxt = fs.readFileSync(path.join(DIST, '_headers'), 'utf8')

  const canonicalHref = indexHtml.match(/<link\s[^>]*\brel="canonical"[^>]*\bhref="([^"]+)"/i)?.[1] ?? ''
  const ogUrlContent = indexHtml.match(/<meta\s[^>]*\bproperty="og:url"[^>]*\bcontent="([^"]+)"/i)?.[1] ?? ''
  check('index.html canonical 与 og:url 均为 https://sakimu.cn/', canonicalHref === 'https://sakimu.cn/' && ogUrlContent === 'https://sakimu.cn/', `canonical=${canonicalHref}, og:url=${ogUrlContent}`)
  check('index.html 含 Open Graph 与 JSON-LD', indexHtml.includes('og:title') && indexHtml.includes('application/ld+json'))

  const referencedAssets = []
  for (const m of indexHtml.matchAll(/<link\s[^>]*\brel="[^"]*\b(?:icon|apple-touch-icon|manifest)\b[^"]*"[^>]*\bhref="(\/[^"?#]+)"/gi)) {
    referencedAssets.push(m[1])
  }
  for (const m of indexHtml.matchAll(/<meta\s[^>]*\b(?:property="og:image"|name="twitter:image")[^>]*\bcontent="https:\/\/sakimu\.cn(\/[^"?#]+)"/gi)) {
    referencedAssets.push(m[1])
  }
  const ldJsonRaw = indexHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/i)?.[1]
  if (ldJsonRaw) {
    const ldJson = JSON.parse(ldJsonRaw)
    for (const node of ldJson['@graph'] || [ldJson]) {
      if (typeof node.logo === 'string' && node.logo.startsWith('https://sakimu.cn/')) {
        referencedAssets.push(node.logo.slice('https://sakimu.cn'.length))
      }
    }
  }
  check('index.html 声明了本地 icon/OG/Twitter/JSON-LD 图片', referencedAssets.length >= 4, `count=${referencedAssets.length}`)
  for (const relUrl of new Set(referencedAssets)) {
    const relPath = relUrl.replace(/^\/+/, '')
    check(`引用的本地资源存在 dist/${relPath}`, fs.existsSync(path.join(DIST, relPath)))
  }

  for (const disallowed of ['/api/', '/admin', '/pay', '/deposit/admin', '/deposit/result']) {
    check(`robots.txt 包含 Disallow: ${disallowed}`, robotsTxt.includes(`Disallow: ${disallowed}`))
  }
  check('robots.txt 声明 Sitemap', robotsTxt.includes('Sitemap: https://sakimu.cn/sitemap.xml'))

  for (const excluded of ['https://sakimu.cn/admin', 'https://sakimu.cn/pay', '/deposit/admin', '/deposit/result']) {
    check(`sitemap.xml 不包含 noindex 路径 ${excluded}`, !sitemapXml.includes(excluded))
  }
  for (const included of [
    'https://sakimu.cn/',
    'https://sakimu.cn/services',
    'https://sakimu.cn/cases',
    'https://sakimu.cn/contact',
    'https://sakimu.cn/legal/terms',
  ]) {
    check(`sitemap.xml 包含 ${included}`, sitemapXml.includes(`<loc>${included}</loc>`))
  }

  for (const token of [
    'Strict-Transport-Security:',
    'X-Content-Type-Options: nosniff',
    'X-Frame-Options: DENY',
    'Referrer-Policy:',
    'Permissions-Policy:',
    'Cross-Origin-Opener-Policy:',
    'X-Permitted-Cross-Domain-Policies: none',
    'Content-Security-Policy:',
    'Cache-Control: public, max-age=31536000, immutable',
    '/api/*\n',
    '/admin\n',
    '/pay\n',
    '/deposit/admin\n',
    '/deposit/result\n',
  ]) {
    const normalizedHeaders = headersTxt.replace(/\r\n/g, '\n')
    check(`_headers 包含 ${token.trim()}`, normalizedHeaders.includes(token))
  }

  // 模拟 Cloudflare Pages _headers 通配符拼接语义，确保 Cache-Control / X-Robots-Tag 零重复拼接
  const headerRules = []
  let currentRule = null
  for (const rawLine of headersTxt.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    if (!/^\s/.test(rawLine)) {
      const pattern = new RegExp(`^${trimmed.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`)
      currentRule = { path: trimmed, pattern, entries: [] }
      headerRules.push(currentRule)
      continue
    }
    if (currentRule && trimmed.includes(':')) {
      const idx = trimmed.indexOf(':')
      currentRule.entries.push([trimmed.slice(0, idx).trim().toLowerCase(), trimmed.slice(idx + 1).trim()])
    }
  }
  const sampleHeaderPaths = [
    '/',
    '/services',
    '/cases',
    '/contact',
    '/legal/terms',
    `/assets/${entryCss}`,
    `/assets/${entryJs}`,
    '/assets/favicon.webp',
    '/api/health',
    '/admin',
    '/admin/orders',
    '/pay',
    '/deposit/admin',
    '/deposit/result',
    '/robots.txt',
    '/sitemap.xml',
  ]
  const noindexPaths = new Set(['/api/health', '/admin', '/admin/orders', '/pay', '/deposit/admin', '/deposit/result'])
  let duplicateHeaderDetail = ''
  let policyMismatchDetail = ''
  for (const samplePath of sampleHeaderPaths) {
    const merged = new Map()
    for (const rule of headerRules) {
      if (!rule.pattern.test(samplePath)) continue
      for (const [k, v] of rule.entries) {
        const list = merged.get(k) || []
        list.push(v)
        merged.set(k, list)
      }
    }
    for (const k of ['cache-control', 'x-robots-tag']) {
      const vals = merged.get(k) || []
      if (vals.length > 1) {
        duplicateHeaderDetail = `${samplePath} ${k}=[${vals.join(' | ')}]`
        break
      }
    }
    if (duplicateHeaderDetail) break
    if (noindexPaths.has(samplePath)) {
      const robots = (merged.get('x-robots-tag') || []).join(', ')
      const cc = (merged.get('cache-control') || []).join(', ')
      if (robots !== 'noindex, nofollow' || cc !== 'no-store') {
        policyMismatchDetail = `${samplePath} robots="${robots}" cache="${cc}"`
        break
      }
    }
  }
  check('_headers 通配符模拟零重复 Cache-Control / X-Robots-Tag 拼接', !duplicateHeaderDetail, duplicateHeaderDetail)
  check('_headers 敏感路径严格声明 noindex, nofollow + no-store', !policyMismatchDetail, policyMismatchDetail)

  console.log('\n【3】Node 静态服务与安全头契约实测')
  const shared = buildAlipayConfig({ PUBLIC_BASE_URL: 'https://sakimu.cn', ALIPAY_ENV: 'prod' })
  const config = { port: 0, publicDir: DIST, dataDir: DIST, ...shared }
  const service = createService({ config, store: createKvStore(createMemoryKv()) })
  const { app } = createApp({ config, service, alipayReady: false, enableRequestLog: false })
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const baseUrl = `http://127.0.0.1:${server.address().port}`

  try {
    const homeRes = await fetch(`${baseUrl}/`)
    assert.equal(homeRes.status, 200)
    check('首页返回 Content-Security-Policy', Boolean(homeRes.headers.get('content-security-policy')))
    check('首页返回 X-Frame-Options: DENY', homeRes.headers.get('x-frame-options') === 'DENY')
    check('首页返回 X-Content-Type-Options: nosniff', homeRes.headers.get('x-content-type-options') === 'nosniff')

    const cssRes = await fetch(`${baseUrl}/assets/${entryCss}`)
    assert.equal(cssRes.status, 200)
    check(
      '哈希资源返回 immutable 1y 缓存头',
      cssRes.headers.get('cache-control') === 'public, max-age=31536000, immutable',
    )

    for (const noIndexRoute of ['/admin', '/pay', '/deposit/admin', '/deposit/result']) {
      const res = await fetch(`${baseUrl}${noIndexRoute}`)
      assert.equal(res.status, 200)
      check(
        `${noIndexRoute} 返回 noindex, nofollow + no-store`,
        res.headers.get('x-robots-tag') === 'noindex, nofollow' && res.headers.get('cache-control') === 'no-store',
      )
    }
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }

  console.log(`\nverify:dist 全部通过（${passed} 项）\n`)
}

main().catch((error) => {
  console.error(error.message || error)
  process.exit(1)
})
