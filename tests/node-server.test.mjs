import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { createApp } from '../server/index.mjs'
import { buildAlipayConfig } from '../shared/config.js'
import { createService } from '../shared/service.js'
import { createKvStore } from '../shared/store-kv.js'

const ADMIN_TOKEN = 'node-server-parity-test-token-32!!'
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const PRIVATE_B64 = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')
const PUBLIC_B64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')

function createMemoryKv() {
  const store = new Map()
  return {
    async get(key) {
      return store.get(key)?.value ?? null
    },
    async put(key, value, options = {}) {
      store.set(key, { value: String(value), metadata: options.metadata ?? null })
    },
    async list({ prefix = '' } = {}) {
      const keys = []
      for (const [name, entry] of store.entries()) {
        if (name.startsWith(prefix)) keys.push({ name, metadata: entry.metadata })
      }
      return { keys, list_complete: true }
    },
  }
}

function assertApiSecurityHeaders(res) {
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(res.headers.get('x-frame-options'), 'DENY')
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer')
  assert.equal(res.headers.get('x-permitted-cross-domain-policies'), 'none')
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow')
}

describe('Node server/index.mjs security & edge parity', () => {
  let server
  let baseUrl
  let tmpPublicDir

  before(async () => {
    tmpPublicDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sakimu-public-'))
    await fs.writeFile(path.join(tmpPublicDir, 'index.html'), '<!doctype html><html><body>ok</body></html>', 'utf8')
    await fs.mkdir(path.join(tmpPublicDir, 'assets'), { recursive: true })
    await fs.writeFile(path.join(tmpPublicDir, 'assets', 'app-abc123.js'), 'console.log(1)', 'utf8')

    const shared = buildAlipayConfig({
      PUBLIC_BASE_URL: 'https://sakimu.cn',
      ALIPAY_ENV: 'prod',
      ALIPAY_APP_ID: '2021000000000000',
      ALIPAY_PRIVATE_KEY: PRIVATE_B64,
      ALIPAY_PUBLIC_KEY: PUBLIC_B64,
      ADMIN_TOKEN,
      DEPOSIT_AMOUNT: '5.00',
    })
    const config = { port: 0, publicDir: tmpPublicDir, dataDir: tmpPublicDir, ...shared }
    const service = createService({ config, store: createKvStore(createMemoryKv()) })
    const { app } = createApp({ config, service, alipayReady: true, enableRequestLog: false })

    server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s))
    })
    baseUrl = `http://127.0.0.1:${server.address().port}`
  })

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve))
    }
    if (tmpPublicDir) {
      await fs.rm(tmpPublicDir, { recursive: true, force: true })
    }
  })

  it('attaches full API security headers on GET/HEAD health, config, 404, and 302 return', async () => {
    const health = await fetch(`${baseUrl}/api/health`)
    assert.equal(health.status, 200)
    assertApiSecurityHeaders(health)
    const healthJson = await health.json()
    assert.equal(healthJson.ok, true)

    const headHealth = await fetch(`${baseUrl}/api/health`, { method: 'HEAD' })
    assert.equal(headHealth.status, 200)
    assertApiSecurityHeaders(headHealth)

    const notFound = await fetch(`${baseUrl}/api/not-found-path`)
    assert.equal(notFound.status, 404)
    assertApiSecurityHeaders(notFound)

    const ret = await fetch(`${baseUrl}/api/alipay/return`, { redirect: 'manual' })
    assert.equal(ret.status, 302)
    assertApiSecurityHeaders(ret)

    const badRet = await fetch(`${baseUrl}/api/alipay/return?out_trade_no=${'X'.repeat(200)}`, { redirect: 'manual' })
    assert.equal(badRet.status, 302)
    assert.equal(badRet.headers.get('location'), 'https://sakimu.cn/deposit/result?status=UNKNOWN')
    assertApiSecurityHeaders(badRet)

    const hugeAdminTok = await fetch(`${baseUrl}/api/admin/orders`, {
      headers: { 'x-admin-token': 'x'.repeat(512) },
    })
    assert.equal(hugeAdminTok.status, 401)
    assertApiSecurityHeaders(hugeAdminTok)
  })

  it('enforces strict HTTP methods (405 + Allow) across all API routes', async () => {
    const adminHeaders = { 'x-admin-token': ADMIN_TOKEN }
    const cases = [
      ['/api/health', 'POST', {}, 'GET, HEAD'],
      ['/api/deposit/config', 'POST', {}, 'GET'],
      ['/api/deposit/orders', 'GET', {}, 'POST'],
      ['/api/deposit/orders/SM20260101000000ABCD', 'DELETE', {}, 'GET'],
      ['/api/deposit/orders/SM20260101000000ABCD/sync', 'GET', {}, 'POST'],
      ['/api/alipay/notify', 'GET', {}, 'POST'],
      ['/api/alipay/return', 'POST', {}, 'GET'],
      ['/api/admin/orders', 'POST', adminHeaders, 'GET'],
      ['/api/admin/orders/export', 'POST', adminHeaders, 'GET'],
      ['/api/admin/orders/SM20260101000000ABCD/sync', 'GET', adminHeaders, 'POST'],
      ['/api/admin/orders/SM20260101000000ABCD/close', 'GET', adminHeaders, 'POST'],
      ['/api/admin/orders/SM20260101000000ABCD/refund', 'GET', adminHeaders, 'POST'],
      ['/api/admin/refund-query', 'POST', adminHeaders, 'GET'],
      ['/api/admin/bill', 'POST', adminHeaders, 'GET'],
    ]

    for (const [route, method, headers, allow] of cases) {
      const res = await fetch(`${baseUrl}${route}`, { method, headers })
      assert.equal(res.status, 405, `${method} ${route} should be 405`)
      assert.equal(res.headers.get('allow'), allow, `${method} ${route} Allow header`)
      assertApiSecurityHeaders(res)
    }

    const optRes = await fetch(`${baseUrl}/api/deposit/orders`, { method: 'OPTIONS' })
    assert.equal(optRes.status, 405)
    assert.equal(optRes.headers.get('allow'), 'POST')
    assert.equal(optRes.headers.get('access-control-allow-origin'), null)
    assertApiSecurityHeaders(optRes)

    const csrfRes = await fetch(`${baseUrl}/api/deposit/orders`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ name: 'a', contact: '13800001111' }),
    })
    assert.equal(csrfRes.status, 415)
    assert.equal((await csrfRes.json()).code, 'UNSUPPORTED_MEDIA_TYPE')
    assertApiSecurityHeaders(csrfRes)
  })

  it('returns clean 413 for oversized payloads and 400 for malformed JSON / array JSON / invalid params', async () => {
    const adminHeaders = { 'x-admin-token': ADMIN_TOKEN }

    const bigJson = await fetch(`${baseUrl}/api/deposit/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'a', contact: '13800001111', remark: 'x'.repeat(70 * 1024) }),
    })
    assert.equal(bigJson.status, 413)
    assertApiSecurityHeaders(bigJson)
    assert.equal((await bigJson.json()).code, 'PAYLOAD_TOO_LARGE')

    const bigNotify = await fetch(`${baseUrl}/api/alipay/notify`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: `a=${'x'.repeat(1024 * 1024 + 32)}`,
    })
    assert.equal(bigNotify.status, 413)
    assertApiSecurityHeaders(bigNotify)

    const badJson = await fetch(`${baseUrl}/api/deposit/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{invalid',
    })
    assert.equal(badJson.status, 400)
    assertApiSecurityHeaders(badJson)

    const arrayJson = await fetch(`${baseUrl}/api/deposit/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '[1,2,3]',
    })
    assert.equal(arrayJson.status, 400)
    assertApiSecurityHeaders(arrayJson)

    const badEncoding = await fetch(`${baseUrl}/api/deposit/orders/%E0%A4%A`)
    assert.equal(badEncoding.status, 400)
    assertApiSecurityHeaders(badEncoding)

    for (const query of ['limit=abc', 'limit=0', 'status=INVALID_STATUS']) {
      const res = await fetch(`${baseUrl}/api/admin/orders?${query}`, { headers: adminHeaders })
      assert.equal(res.status, 400, `/api/admin/orders?${query} should be 400`)
      assertApiSecurityHeaders(res)

      const csvErr = await fetch(`${baseUrl}/api/admin/orders/export?${query}`, { headers: adminHeaders })
      assert.equal(csvErr.status, 400, `/api/admin/orders/export?${query} should be 400`)
      assertApiSecurityHeaders(csvErr)
    }

    const unauthExport = await fetch(`${baseUrl}/api/admin/orders/export`)
    assert.equal(unauthExport.status, 401)
    assertApiSecurityHeaders(unauthExport)

    const okExport = await fetch(`${baseUrl}/api/admin/orders/export`, { headers: adminHeaders })
    assert.equal(okExport.status, 200)
    assertApiSecurityHeaders(okExport)
    assert.equal(okExport.headers.get('content-type'), 'text/csv; charset=utf-8')
    assert.match(okExport.headers.get('content-disposition') ?? '', /^attachment; filename="sakimu-orders-\d{4}-\d{2}-\d{2}\.csv"$/)
    const okCsvBytes = new Uint8Array(await okExport.arrayBuffer())
    assert.deepEqual([...okCsvBytes.slice(0, 3)], [0xef, 0xbb, 0xbf])
    assert.ok(new TextDecoder('utf-8').decode(okCsvBytes).startsWith('订单号,'))

    const badBillDate = await fetch(`${baseUrl}/api/admin/bill?date=2026-02-30`, { headers: adminHeaders })
    assert.equal(badBillDate.status, 400)
    const badBillType = await fetch(`${baseUrl}/api/admin/bill?type=evil&date=2026-10-01`, { headers: adminHeaders })
    assert.equal(badBillType.status, 400)
    const emptyRefundQuery = await fetch(`${baseUrl}/api/admin/refund-query`, { headers: adminHeaders })
    assert.equal(emptyRefundQuery.status, 400)
  })

  it('attaches page security headers, immutable asset caching, and noindex/no-store on sensitive SPA routes', async () => {
    const home = await fetch(`${baseUrl}/`)
    assert.equal(home.status, 200)
    assert.equal(home.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(home.headers.get('x-frame-options'), 'DENY')
    assert.equal(home.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups')
    assert.equal(home.headers.get('x-permitted-cross-domain-policies'), 'none')
    assert.ok(home.headers.get('content-security-policy')?.includes("default-src 'self'"))
    assert.equal(home.headers.get('cache-control'), 'no-cache')
    assert.equal(home.headers.get('x-robots-tag'), null)

    const asset = await fetch(`${baseUrl}/assets/app-abc123.js`)
    assert.equal(asset.status, 200)
    assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable')

    for (const sensitivePath of ['/admin', '/deposit/admin', '/deposit/result', '/pay']) {
      const res = await fetch(`${baseUrl}${sensitivePath}`)
      assert.equal(res.status, 200)
      assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow')
      assert.equal(res.headers.get('cache-control'), 'no-store')
    }

    for (const badMethod of ['POST', 'OPTIONS', 'DELETE']) {
      const res = await fetch(`${baseUrl}/`, { method: badMethod })
      assert.equal(res.status, 405, `${badMethod} / should be 405`)
      assert.equal(res.headers.get('allow'), 'GET, HEAD')
      assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow')
      assert.equal(res.headers.get('cache-control'), 'no-store')
      assert.equal(res.headers.get('access-control-allow-origin'), null)
    }
  })
})
