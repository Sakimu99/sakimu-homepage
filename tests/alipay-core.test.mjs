import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { describe, it } from 'node:test'
import {
  MAX_GATEWAY_RESPONSE_BYTES,
  buildPayForm,
  execute,
  parseNotifyBody,
  signParams,
  verifyParams,
} from '../shared/alipay-core.js'
import { AlipayError } from '../shared/errors.js'

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const PRIVATE_PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const PUBLIC_PEM = publicKey.export({ type: 'spki', format: 'pem' }).toString()
const PRIVATE_B64 = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')
const PUBLIC_B64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')

function makeCfg(overrides = {}) {
  return {
    appId: '2021000000000000',
    gateway: 'https://openapi.alipay.com/gateway.do',
    signType: 'RSA2',
    notifyUrl: 'https://sakimu.cn/api/alipay/notify',
    returnUrl: 'https://sakimu.cn/api/alipay/return',
    privateKey: PRIVATE_B64,
    alipayPublicKey: PUBLIC_B64,
    ...overrides,
  }
}

describe('shared/alipay-core.js PEM/Base64 signing, charset parsing & gateway error handling', () => {
  it('signs and verifies RSA2 with multi-line PEM, escaped-\\n PEM, and raw Base64 keys', async () => {
    const formats = [
      { label: 'raw base64', privateKey: PRIVATE_B64, alipayPublicKey: PUBLIC_B64 },
      { label: 'multiline PEM', privateKey: PRIVATE_PEM, alipayPublicKey: PUBLIC_PEM },
      {
        label: 'escaped \\n PEM',
        privateKey: PRIVATE_PEM.replace(/\n/g, '\\n'),
        alipayPublicKey: PUBLIC_PEM.replace(/\n/g, '\\n'),
      },
    ]

    for (const fmt of formats) {
      const cfg = makeCfg({ privateKey: fmt.privateKey, alipayPublicKey: fmt.alipayPublicKey })
      const payload = {
        app_id: cfg.appId,
        out_trade_no: 'SM20261220194000ABCD',
        trade_status: 'TRADE_SUCCESS',
        total_amount: '5.00',
        sign_type: 'RSA2',
      }
      const sign = await signParams(payload, cfg, { excludeSignType: true })
      assert.equal(
        await verifyParams({ ...payload, sign }, cfg),
        true,
        `${fmt.label} sign+verify should succeed`,
      )
      assert.equal(
        await verifyParams({ ...payload, total_amount: '0.01', sign }, cfg),
        false,
        `${fmt.label} tampered amount must fail`,
      )
      assert.equal(await verifyParams({ ...payload }, cfg), false, 'missing sign must fail')
    }

    // buildPayForm works cleanly with PEM keys too
    const form = await buildPayForm({
      cfg: makeCfg({ privateKey: PRIVATE_PEM, alipayPublicKey: PUBLIC_PEM }),
      outTradeNo: 'SM_PEM_1',
      totalAmount: '5.00',
      subject: '测试定金',
      payMethod: 'wap',
      quitUrl: 'https://sakimu.cn/deposit/result?out_trade_no=SM_PEM_1',
    })
    assert.equal(form.method, 'alipay.trade.wap.pay')
    assert.ok(form.params.sign.length > 100)
  })

  it('decodes both UTF-8 and GBK percent-encoded Alipay notify payloads accurately', () => {
    const utf8Body = new URLSearchParams({
      charset: 'utf-8',
      subject: '咲梦定金',
      out_trade_no: 'SM_UTF8',
    }).toString()
    const utf8Parsed = parseNotifyBody(utf8Body)
    assert.equal(utf8Parsed.charset, 'utf-8')
    assert.equal(utf8Parsed.params.subject, '咲梦定金')

    // "定金" in GBK is 0xB6 0xA8 0xBD 0xF0
    const gbkBody = 'charset=gbk&out_trade_no=SM_GBK&subject=%B6%A8%BD%F0'
    const gbkParsed = parseNotifyBody(gbkBody, 'application/x-www-form-urlencoded;charset=GBK')
    assert.equal(gbkParsed.charset, 'gbk')
    assert.equal(gbkParsed.params.subject, '定金')
    assert.equal(gbkParsed.params.out_trade_no, 'SM_GBK')

    // Prototype-pollution keys (__proto__, constructor, prototype) are stripped in both UTF-8 and GBK
    const pollutedUtf8 = parseNotifyBody('__proto__=evil&constructor=bad&prototype=nope&out_trade_no=SM_SAFE')
    assert.equal(Object.getPrototypeOf(pollutedUtf8.params), null)
    assert.equal(pollutedUtf8.params.__proto__, undefined)
    assert.equal(pollutedUtf8.params.constructor, undefined)
    assert.equal(pollutedUtf8.params.out_trade_no, 'SM_SAFE')

    const pollutedGbk = parseNotifyBody('charset=gbk&__proto__=evil&out_trade_no=SM_SAFE_GBK')
    assert.equal(Object.getPrototypeOf(pollutedGbk.params), null)
    assert.equal(pollutedGbk.params.__proto__, undefined)
    assert.equal(pollutedGbk.params.out_trade_no, 'SM_SAFE_GBK')
  })

  it('maps HTTP non-2xx, non-JSON, timeout, and Alipay sub_code errors into structured AlipayError', async () => {
    const cfg = makeCfg()

    await assert.rejects(
      () =>
        execute({
          cfg,
          method: 'alipay.trade.query',
          bizContent: { out_trade_no: 'SM1' },
          fetchImpl: async () => new Response('Bad Gateway', { status: 502 }),
        }),
      (err) => err instanceof AlipayError && err.code === 'HTTP_ERROR',
    )

    await assert.rejects(
      () =>
        execute({
          cfg,
          method: 'alipay.trade.query',
          bizContent: { out_trade_no: 'SM1' },
          fetchImpl: async () => new Response('not-json', { status: 200 }),
        }),
      (err) => err instanceof AlipayError && err.code === 'BAD_RESPONSE',
    )

    await assert.rejects(
      () =>
        execute({
          cfg,
          method: 'alipay.trade.query',
          bizContent: { out_trade_no: 'SM1' },
          fetchImpl: async () =>
            new Response(
              JSON.stringify({
                alipay_trade_query_response: {
                  code: '40004',
                  msg: 'Business Failed',
                  sub_code: 'ACQ.TRADE_NOT_EXIST',
                  sub_msg: '交易不存在',
                },
              }),
              { status: 200 },
            ),
        }),
      (err) => err instanceof AlipayError && err.code === 'ACQ.TRADE_NOT_EXIST',
    )

    await assert.rejects(
      () =>
        execute({
          cfg,
          method: 'alipay.trade.query',
          bizContent: { out_trade_no: 'SM1' },
          timeoutMs: 20,
          fetchImpl: async (_url, { signal }) =>
            new Promise((_resolve, reject) => {
              // Keep Node 22 event loop ref'd while AbortSignal.timeout fires
              const keepAlive = setTimeout(() => reject(new Error('test timeout fallback')), 2000)
              const onAbort = () => {
                clearTimeout(keepAlive)
                reject(signal.reason)
              }
              if (signal.aborted) onAbort()
              else signal.addEventListener('abort', onAbort, { once: true })
            }),
        }),
      (err) => err instanceof AlipayError && err.code === 'TIMEOUT',
    )

    // redirect: 'manual' is enforced and oversized gateway responses (>1 MiB) are rejected cleanly
    let observedRedirect = ''
    await assert.rejects(
      () =>
        execute({
          cfg,
          method: 'alipay.trade.query',
          bizContent: { out_trade_no: 'SM1' },
          fetchImpl: async (_url, init) => {
            observedRedirect = init.redirect
            return new Response(null, { status: 302, headers: { location: 'https://evil.example/' } })
          },
        }),
      (err) => err instanceof AlipayError && err.code === 'HTTP_ERROR',
    )
    assert.equal(observedRedirect, 'manual')

    await assert.rejects(
      () =>
        execute({
          cfg,
          method: 'alipay.trade.query',
          bizContent: { out_trade_no: 'SM1' },
          fetchImpl: async () =>
            new Response('x', {
              status: 200,
              headers: { 'content-length': String(MAX_GATEWAY_RESPONSE_BYTES + 1) },
            }),
        }),
      (err) => err instanceof AlipayError && err.code === 'RESPONSE_TOO_LARGE',
    )

    await assert.rejects(
      () =>
        execute({
          cfg,
          method: 'alipay.trade.query',
          bizContent: { out_trade_no: 'SM1' },
          fetchImpl: async () =>
            new Response(
              new ReadableStream({
                start(controller) {
                  controller.enqueue(new Uint8Array(600 * 1024).fill(97))
                  controller.enqueue(new Uint8Array(600 * 1024).fill(98))
                  controller.close()
                },
              }),
              { status: 200 },
            ),
        }),
      (err) => err instanceof AlipayError && err.code === 'RESPONSE_TOO_LARGE',
    )
  })
})
