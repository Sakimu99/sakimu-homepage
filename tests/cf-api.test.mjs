import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { describe, it } from 'node:test'
import { onRequest } from '../functions/api/[[path]].js'
import { safeTokenEqual } from '../shared/http-security.js'

const ORIGIN = 'https://sakimu.cn'
const ADMIN_TOKEN = 'test-admin-secret-token-32chars!!'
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

function makeEnv(overrides = {}) {
  return {
    ORDERS: createMemoryKv(),
    PUBLIC_BASE_URL: ORIGIN,
    ALIPAY_ENV: 'prod',
    ALIPAY_APP_ID: '2021000000000000',
    ALIPAY_PRIVATE_KEY: PRIVATE_B64,
    ALIPAY_PUBLIC_KEY: PUBLIC_B64,
    ADMIN_TOKEN,
    DEPOSIT_AMOUNT: '5.00',
    ...overrides,
  }
}

function callApi(path, { method = 'GET', headers = {}, body, env = makeEnv() } = {}) {
  const req = new Request(`${ORIGIN}${path}`, { method, headers, body })
  return onRequest({ request: req, env })
}

function assertApiSecurityHeaders(res) {
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(res.headers.get('x-frame-options'), 'DENY')
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer')
  assert.equal(res.headers.get('x-permitted-cross-domain-policies'), 'none')
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow')
}

function signContent(params, excludeSignType) {
  return Object.keys(params)
    .filter((key) => key !== 'sign')
    .filter((key) => !(excludeSignType && key === 'sign_type'))
    .filter((key) => params[key] !== undefined && params[key] !== null && String(params[key]) !== '')
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&')
}

describe('CF Pages Functions /api/* security & contract hardening', () => {
  it('attaches full API security headers on health, HEAD, config, 404, and 302 return', async () => {
    const env = makeEnv()

    const health = await callApi('/api/health', { env })
    assert.equal(health.status, 200)
    assertApiSecurityHeaders(health)
    const healthJson = await health.json()
    assert.equal(healthJson.ok, true)
    assert.ok(!JSON.stringify(healthJson).includes(ADMIN_TOKEN))
    assert.ok(!JSON.stringify(healthJson).includes(PRIVATE_B64.slice(0, 24)))

    const headHealth = await callApi('/api/health', { method: 'HEAD', env })
    assert.equal(headHealth.status, 200)
    assert.equal(await headHealth.text(), '')
    assertApiSecurityHeaders(headHealth)

    const cfg = await callApi('/api/deposit/config', { env })
    assert.equal(cfg.status, 200)
    assertApiSecurityHeaders(cfg)
    const cfgText = await cfg.text()
    assert.ok(!cfgText.includes(PRIVATE_B64.slice(0, 24)))
    assert.ok(!cfgText.includes(ADMIN_TOKEN))

    const notFound = await callApi('/api/does-not-exist', { env })
    assert.equal(notFound.status, 404)
    assertApiSecurityHeaders(notFound)

    const ret = await callApi('/api/alipay/return', { env })
    assert.equal(ret.status, 302)
    assert.equal(ret.headers.get('location'), `${ORIGIN}/deposit/result?status=UNKNOWN`)
    assertApiSecurityHeaders(ret)

    // Oversized or control-char out_trade_no in /api/alipay/return is dropped safely
    const badRet = await callApi(`/api/alipay/return?out_trade_no=${'X'.repeat(200)}`, { env })
    assert.equal(badRet.status, 302)
    assert.equal(badRet.headers.get('location'), `${ORIGIN}/deposit/result?status=UNKNOWN`)
    assertApiSecurityHeaders(badRet)
  })

  it('enforces strict HTTP methods (405 + Allow) across public and state-mutating admin routes', async () => {
    const env = makeEnv()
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

    for (const [path, method, headers, allow] of cases) {
      const res = await callApi(path, { method, headers, env })
      assert.equal(res.status, 405, `${method} ${path} should be 405`)
      assert.equal(res.headers.get('allow'), allow, `${method} ${path} Allow header`)
      assertApiSecurityHeaders(res)
    }

    // OPTIONS preflight returns strict 405 + Allow without wildcard CORS
    const optRes = await callApi('/api/deposit/orders', { method: 'OPTIONS', env })
    assert.equal(optRes.status, 405)
    assert.equal(optRes.headers.get('allow'), 'POST')
    assert.equal(optRes.headers.get('access-control-allow-origin'), null)
    assertApiSecurityHeaders(optRes)

    // Non-JSON Content-Type (e.g. text/plain form CSRF) is rejected with 415
    const csrfRes = await callApi('/api/deposit/orders', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ name: 'a', contact: '13800001111' }),
      env,
    })
    assert.equal(csrfRes.status, 415)
    assert.equal((await csrfRes.json()).code, 'UNSUPPORTED_MEDIA_TYPE')
    assertApiSecurityHeaders(csrfRes)
  })

  it('enforces body size caps (413) on JSON endpoints and Alipay notify', async () => {
    const env = makeEnv()

    const bigJson = await callApi('/api/deposit/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'a', contact: '13800001111', remark: 'x'.repeat(70 * 1024) }),
      env,
    })
    assert.equal(bigJson.status, 413)
    assertApiSecurityHeaders(bigJson)

    const declaredBig = await callApi('/api/deposit/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': String(100 * 1024) },
      body: '{}',
      env,
    })
    assert.equal(declaredBig.status, 413)

    // Chunked stream exceeding 64 KiB without Content-Length header
    const chunkedStream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(40 * 1024).fill(97))
        controller.enqueue(new Uint8Array(40 * 1024).fill(98))
        controller.close()
      },
    })
    const streamReq = new Request(`${ORIGIN}/api/deposit/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: chunkedStream,
      duplex: 'half',
    })
    const streamRes = await onRequest({ request: streamReq, env })
    assert.equal(streamRes.status, 413)
    assertApiSecurityHeaders(streamRes)

    const bigNotify = await callApi('/api/alipay/notify', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'a='.concat('x'.repeat(1024 * 1024 + 16)),
      env,
    })
    assert.equal(bigNotify.status, 413)
    assertApiSecurityHeaders(bigNotify)
  })

  it('rejects malformed percent-encoding, control chars, non-object JSON, and invalid admin limit with 400', async () => {
    const env = makeEnv()
    const adminHeaders = { 'x-admin-token': ADMIN_TOKEN }

    const badEncoding = await callApi('/api/deposit/orders/%E0%A4%A', { env })
    assert.equal(badEncoding.status, 400)
    assertApiSecurityHeaders(badEncoding)

    const badAdminEncoding = await callApi('/api/admin/orders/%E0%A4%A/close', {
      method: 'POST',
      headers: adminHeaders,
      env,
    })
    assert.equal(badAdminEncoding.status, 400)

    const arrayJson = await callApi('/api/deposit/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '[1,2,3]',
      env,
    })
    assert.equal(arrayJson.status, 400)

    for (const badLimit of ['abc', '0', '-5', '1.5']) {
      const res = await callApi(`/api/admin/orders?limit=${badLimit}`, { headers: adminHeaders, env })
      assert.equal(res.status, 400, `limit=${badLimit} should be 400`)
      assertApiSecurityHeaders(res)
    }

    // Large valid positive integer is safely clamped instead of failing
    const clamped = await callApi('/api/admin/orders?limit=99999', { headers: adminHeaders, env })
    assert.equal(clamped.status, 200)
  })

  it('enforces constant-time admin auth (401/503) and runs full order -> RSA2 notify flow', async () => {
    const env = makeEnv()

    const unconfigured = await callApi('/api/admin/orders', { env: makeEnv({ ADMIN_TOKEN: '' }) })
    assert.equal(unconfigured.status, 503)

    const shortToken = await callApi('/api/admin/orders', { headers: { 'x-admin-token': 'short' }, env })
    assert.equal(shortToken.status, 401)

    const wrongSameLen = await callApi('/api/admin/orders', {
      headers: { 'x-admin-token': 'x'.repeat(ADMIN_TOKEN.length) },
      env,
    })
    assert.equal(wrongSameLen.status, 401)

    const oversizedToken = await callApi('/api/admin/orders', {
      headers: { 'x-admin-token': 'x'.repeat(512) },
      env,
    })
    assert.equal(oversizedToken.status, 401)
    assert.equal(await safeTokenEqual(ADMIN_TOKEN, ADMIN_TOKEN), true)
    assert.equal(await safeTokenEqual('', ADMIN_TOKEN), false)
    assert.equal(await safeTokenEqual('x'.repeat(300), 'x'.repeat(300)), false)

    // Create order -> 201
    const created = await callApi('/api/deposit/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '测试客户', contact: '13800001234', type: 'AI 应用', remark: '单测' }),
      env,
    })
    assert.equal(created.status, 201)
    assertApiSecurityHeaders(created)
    const { order } = await created.json()
    assert.ok(order.out_trade_no.startsWith('SM'))
    assert.equal(order.amount, '5.00')

    // Valid RSA2 notify -> success -> PAID
    const notify = {
      notify_time: '2026-12-20 17:00:00',
      notify_type: 'trade_status_sync',
      notify_id: 'unit-notify-1',
      app_id: '2021000000000000',
      charset: 'utf-8',
      version: '1.0',
      sign_type: 'RSA2',
      trade_no: '2026122022001400000000000001',
      out_trade_no: order.out_trade_no,
      trade_status: 'TRADE_SUCCESS',
      total_amount: '5.00',
    }
    notify.sign = crypto.createSign('RSA-SHA256').update(signContent(notify, true), 'utf8').sign(privateKey, 'base64')

    const notifyRes = await callApi('/api/alipay/notify', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(notify).toString(),
      env,
    })
    assert.equal(notifyRes.status, 200)
    assert.equal(await notifyRes.text(), 'success')
    assertApiSecurityHeaders(notifyRes)

    const after = await callApi(`/api/deposit/orders/${order.out_trade_no}`, { env })
    assert.equal(after.status, 200)
    assert.equal((await after.json()).order.status, 'PAID')

    // Forged notify -> failure
    const forged = { ...notify, sign: 'Zm9yZ2Vk' }
    const forgedRes = await callApi('/api/alipay/notify', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(forged).toString(),
      env,
    })
    assert.equal(await forgedRes.text(), 'failure')

    // Admin conversion stats + authenticated formula-safe CSV export
    const unauthCsv = await callApi('/api/admin/orders/export', { env })
    assert.equal(unauthCsv.status, 401)
    assertApiSecurityHeaders(unauthCsv)

    const formulaOrder = await callApi('/api/deposit/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: '=CMD()测试',
        contact: '+8613800005678',
        type: 'AI 应用',
        remark: '@SUM(1+1),"备注"',
      }),
      env,
    })
    assert.equal(formulaOrder.status, 201)

    const adminList = await callApi('/api/admin/orders', {
      headers: { 'x-admin-token': ADMIN_TOKEN },
      env,
    })
    assert.equal(adminList.status, 200)
    const adminBody = await adminList.json()
    assert.equal(adminBody.stats.total, 2)
    assert.equal(adminBody.stats.paid, 1)
    assert.equal(adminBody.stats.unpaid_or_closed, 1)
    assert.equal(adminBody.stats.conversion_rate, 50)

    const csvRes = await callApi('/api/admin/orders/export', {
      headers: { 'x-admin-token': ADMIN_TOKEN },
      env,
    })
    assert.equal(csvRes.status, 200)
    assertApiSecurityHeaders(csvRes)
    assert.equal(csvRes.headers.get('content-type'), 'text/csv; charset=utf-8')
    assert.match(csvRes.headers.get('content-disposition') ?? '', /^attachment; filename="sakimu-orders-\d{4}-\d{2}-\d{2}\.csv"$/)
    const csvBytes = new Uint8Array(await csvRes.arrayBuffer())
    assert.deepEqual([...csvBytes.slice(0, 3)], [0xef, 0xbb, 0xbf])
    const csvText = new TextDecoder('utf-8').decode(csvBytes)
    assert.ok(csvText.startsWith('订单号,'))
    assert.ok(csvText.includes("'=CMD()测试"))
    assert.ok(csvText.includes("'+8613800005678"))
    assert.ok(csvText.includes('"\'@SUM(1+1),""备注"""'))
    assert.ok(!csvText.includes(ADMIN_TOKEN))
  })
})
