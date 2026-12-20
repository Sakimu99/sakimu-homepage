import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildAlipayConfig } from '../shared/config.js'
import { AlipayError, ApiError } from '../shared/errors.js'
import { createService } from '../shared/service.js'
import { createKvStore } from '../shared/store-kv.js'

function createPagedMemoryKv(pageSize = 1000) {
  const map = new Map()
  return {
    raw: map,
    async get(key) {
      return map.get(key)?.value ?? null
    },
    async put(key, value, options = {}) {
      map.set(key, { value: String(value), metadata: options.metadata ?? null })
    },
    async list({ prefix = '', limit = pageSize, cursor } = {}) {
      const all = [...map.entries()]
        .filter(([name]) => name.startsWith(prefix))
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([name, entry]) => ({ name, metadata: entry.metadata }))
      const offset = cursor ? Number(cursor) : 0
      const slice = all.slice(offset, offset + Math.min(limit, pageSize))
      const nextOffset = offset + slice.length
      return {
        keys: slice,
        list_complete: nextOffset >= all.length,
        cursor: nextOffset >= all.length ? undefined : String(nextOffset),
      }
    },
  }
}

function makeEnvService(alipayOverrides = {}, pageSize = 1000) {
  const kv = createPagedMemoryKv(pageSize)
  const store = createKvStore(kv)
  const config = buildAlipayConfig({
    PUBLIC_BASE_URL: 'https://sakimu.cn',
    ALIPAY_ENV: 'prod',
    ALIPAY_APP_ID: '2021000000000000',
    ALIPAY_PRIVATE_KEY: 'secret-priv-key-must-never-leak',
    ALIPAY_PUBLIC_KEY: 'pub-key',
    ADMIN_TOKEN: 'secret-admin-token',
    DEPOSIT_AMOUNT: '5.00',
  })
  const alipay = {
    isMobileUserAgent: () => false,
    buildPayForm: async () => ({ gateway: 'https://openapi.alipay.com/gateway.do', params: { sign: 'ok' } }),
    verifyParams: async () => true,
    tradeQuery: async () => ({ trade_status: 'WAIT_BUYER_PAY' }),
    tradeClose: async () => ({ code: '10000' }),
    tradeRefund: async (_cfg, { refundAmount }) => ({ refund_fee: refundAmount, fund_change: 'Y' }),
    refundQuery: async () => ({ refund_status: 'REFUND_SUCCESS' }),
    billDownloadUrl: async () => ({ bill_download_url: 'https://openapi.alipay.com/bill.zip' }),
    ...alipayOverrides,
  }
  return { kv, store, service: createService({ config, store, alipay }) }
}

describe('shared/service.js payment state machine, concurrency & error sanitization', () => {
  it('enforces strict legal state transitions: CLOSED and REFUNDED never regress to PAID or CLOSED', async () => {
    const { service, store } = makeEnvService()

    // 1. PENDING -> CLOSED; late TRADE_SUCCESS notify must NOT flip CLOSED -> PAID
    const { order: o1 } = await service.createDepositOrder({ name: '关闭测试', contact: '13800003333' })
    const closed = await service.closeOrder(o1.out_trade_no)
    assert.equal(closed.status, 'CLOSED')

    const lateRes = await service.handleNotify({
      app_id: '2021000000000000',
      out_trade_no: o1.out_trade_no,
      trade_status: 'TRADE_SUCCESS',
      trade_no: 'T_LATE',
      total_amount: '5.00',
    })
    assert.equal(lateRes.ok, true)
    const afterLate = await store.getOrder(o1.out_trade_no)
    assert.equal(afterLate.status, 'CLOSED')
    assert.ok(afterLate.events.some((e) => e.type === 'late-paid-after-closed'))

    // 2. PENDING -> PAID -> REFUNDED; subsequent TRADE_SUCCESS or TRADE_CLOSED must keep REFUNDED
    const { order: o2 } = await service.createDepositOrder({ name: '退款终态', contact: '13800004444' })
    await service.handleNotify({
      app_id: '2021000000000000',
      out_trade_no: o2.out_trade_no,
      trade_status: 'TRADE_SUCCESS',
      trade_no: 'T_PAID',
      total_amount: '5.00',
    })
    const refunded = await service.refundOrder(o2.out_trade_no, {})
    assert.equal(refunded.order.status, 'REFUNDED')

    await service.handleNotify({
      app_id: '2021000000000000',
      out_trade_no: o2.out_trade_no,
      trade_status: 'TRADE_SUCCESS',
      trade_no: 'T_PAID',
      total_amount: '5.00',
    })
    await service.handleNotify({
      app_id: '2021000000000000',
      out_trade_no: o2.out_trade_no,
      trade_status: 'TRADE_CLOSED',
      trade_no: 'T_PAID',
      total_amount: '5.00',
    })
    const afterRefundNotify = await store.getOrder(o2.out_trade_no)
    assert.equal(afterRefundNotify.status, 'REFUNDED')
    assert.ok(afterRefundNotify.events.some((e) => e.type === 'notify-after-refunded'))
  })

  it('serializes concurrent full refunds on the same order so cumulative refunds never exceed paid amount', async () => {
    let gatewayCalls = 0
    const { service, store } = makeEnvService({
      tradeRefund: async (_cfg, { refundAmount }) => {
        gatewayCalls += 1
        await new Promise((r) => setTimeout(r, 20))
        return { refund_fee: refundAmount, fund_change: 'Y' }
      },
    })

    const { order } = await service.createDepositOrder({ name: '并发退款', contact: '13800005555' })
    await service.handleNotify({
      app_id: '2021000000000000',
      out_trade_no: order.out_trade_no,
      trade_status: 'TRADE_SUCCESS',
      trade_no: 'T_CONC',
      total_amount: '5.00',
    })

    const results = await Promise.allSettled([
      service.refundOrder(order.out_trade_no, { amount: '5.00' }),
      service.refundOrder(order.out_trade_no, { amount: '5.00' }),
    ])
    const fulfilled = results.filter((r) => r.status === 'fulfilled')
    const rejected = results.filter((r) => r.status === 'rejected')
    assert.equal(fulfilled.length, 1)
    assert.equal(rejected.length, 1)
    assert.equal(rejected[0].reason.status, 409)
    assert.equal(gatewayCalls, 1)

    const saved = await store.getOrder(order.out_trade_no)
    assert.equal(saved.status, 'REFUNDED')
    assert.equal(saved.refunds.length, 1)
  })

  it('sanitizes gateway errors so neither raw Alipay node nor internal error strings leak to clients', async () => {
    const { service } = makeEnvService({
      tradeQuery: async () => {
        throw new AlipayError('ACQ.SYSTEM_ERROR', '系统繁忙', {
          internal_trace: 'secret-trace-id-xyz',
          sub_msg: 'raw-node-detail',
        })
      },
      tradeClose: async () => {
        throw new Error('ECONNREFUSED 10.0.0.5:443 internal-host secret-priv-key')
      },
    })

    const { order } = await service.createDepositOrder({ name: '错误脱敏', contact: '13800006666' })

    await assert.rejects(
      () => service.syncOrder(order.out_trade_no),
      (err) => {
        assert.ok(err instanceof ApiError)
        assert.equal(err.status, 502)
        assert.equal(err.detail?.alipay_code, 'ACQ.SYSTEM_ERROR')
        assert.equal(err.detail?.alipay_node, undefined)
        assert.ok(!JSON.stringify(err.detail).includes('secret-trace-id-xyz'))
        return true
      },
    )

    await assert.rejects(
      () => service.closeOrder(order.out_trade_no),
      (err) => {
        assert.ok(err instanceof ApiError)
        assert.equal(err.status, 502)
        assert.equal(err.code, 'GATEWAY_UNAVAILABLE')
        assert.ok(!err.message.includes('10.0.0.5'))
        assert.ok(!err.message.includes('secret-priv-key'))
        return true
      },
    )
  })

  it('keeps the newest orders in store-kv.js listOrders even across multi-page datasets exceeding 2000 keys', async () => {
    const { store } = makeEnvService({}, 500)
    // Seed 2100 orders across 5 KV pages with monotonically increasing ISO timestamps
    const baseMs = Date.UTC(2026, 0, 1, 0, 0, 0)
    for (let i = 0; i < 2100; i += 1) {
      const iso = new Date(baseMs + i * 1000).toISOString()
      const id = `SM_PAGE_${String(i).padStart(4, '0')}`
      await store.createOrder({
        out_trade_no: id,
        amount: '5.00',
        subject: '定金',
        status: 'PENDING',
        buyer: { name: 'n', contact: '13800000000', type: '其他', remark: '' },
        refunds: [],
        events: [],
        created_at: iso,
        updated_at: iso,
      })
    }

    const latest = await store.listOrders({ limit: 5 })
    assert.equal(latest.length, 5)
    assert.deepEqual(
      latest.map((o) => o.out_trade_no),
      ['SM_PAGE_2099', 'SM_PAGE_2098', 'SM_PAGE_2097', 'SM_PAGE_2096', 'SM_PAGE_2095'],
    )
  })
})
