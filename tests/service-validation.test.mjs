import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildAlipayConfig } from '../shared/config.js'
import { createService } from '../shared/service.js'
import { createKvStore } from '../shared/store-kv.js'

function createMemoryKv() {
  const store = new Map()
  return {
    raw: store,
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

function makeServiceWithStubAlipay(stubOverrides = {}) {
  const kv = createMemoryKv()
  const store = createKvStore(kv)
  const config = buildAlipayConfig({
    PUBLIC_BASE_URL: 'https://sakimu.cn',
    ALIPAY_ENV: 'prod',
    ALIPAY_APP_ID: '2021000000000000',
    ALIPAY_PRIVATE_KEY: 'stub-priv',
    ALIPAY_PUBLIC_KEY: 'stub-pub',
    ADMIN_TOKEN: 'stub-admin-token',
    DEPOSIT_AMOUNT: '5.00',
  })
  const alipay = {
    isMobileUserAgent: () => false,
    buildPayForm: async () => ({ gateway: 'https://example.com', params: { sign: 'ok' } }),
    verifyParams: async () => true,
    tradeQuery: async () => ({ trade_status: 'WAIT_BUYER_PAY' }),
    tradeClose: async () => ({ code: '10000' }),
    tradeRefund: async (_cfg, { refundAmount }) => ({ refund_fee: refundAmount, fund_change: 'Y' }),
    refundQuery: async () => ({ refund_status: 'REFUND_SUCCESS' }),
    billDownloadUrl: async () => ({ bill_download_url: 'https://example.com/bill.zip' }),
    ...stubOverrides,
  }
  return { kv, store, service: createService({ config, store, alipay }) }
}

describe('shared/service.js & shared/store-kv.js validation & edge cases', () => {
  it('handles corrupted KV JSON gracefully without throwing', async () => {
    const { kv, store } = makeServiceWithStubAlipay()
    kv.raw.set('order:SM_CORRUPT', { value: '{broken-json', metadata: null })
    assert.equal(await store.getOrder('SM_CORRUPT'), null)
  })

  it('rejects empty/control-char notify out_trade_no and deduplicates repeated WAIT_BUYER_PAY/PAID events', async () => {
    const { service, store } = makeServiceWithStubAlipay()
    const badNotify = await service.handleNotify({
      app_id: '2021000000000000',
      out_trade_no: '  ',
      trade_status: 'TRADE_SUCCESS',
      total_amount: '5.00',
    })
    assert.equal(badNotify.ok, false)
    assert.equal(badNotify.reason, 'order')

    const { order } = await service.createDepositOrder({ name: '测试', contact: '13800001111' })
    const waitParams = {
      app_id: '2021000000000000',
      out_trade_no: order.out_trade_no,
      trade_status: 'WAIT_BUYER_PAY',
      total_amount: '5.00',
    }
    await service.handleNotify(waitParams)
    await service.handleNotify(waitParams)
    const afterWait = await store.getOrder(order.out_trade_no)
    assert.equal(afterWait.events.filter((e) => e.type === 'waiting').length, 1)

    const paidParams = {
      app_id: '2021000000000000',
      out_trade_no: order.out_trade_no,
      trade_status: 'TRADE_SUCCESS',
      trade_no: 'T123',
      total_amount: '5.00',
    }
    await service.handleNotify(paidParams)
    await service.handleNotify(paidParams)
    const afterPaid = await store.getOrder(order.out_trade_no)
    assert.equal(afterPaid.status, 'PAID')
    assert.equal(afterPaid.events.filter((e) => e.type === 'paid').length, 1)
  })

  it('validates refund precision, partial-to-full transitions, bill dates/types, refundQuery args, and status filters', async () => {
    const { service } = makeServiceWithStubAlipay()
    const { order } = await service.createDepositOrder({ name: '退款测试', contact: '13800002222' })
    await service.handleNotify({
      app_id: '2021000000000000',
      out_trade_no: order.out_trade_no,
      trade_status: 'TRADE_SUCCESS',
      trade_no: 'T456',
      total_amount: '5.00',
    })

    // Reject sub-cent precision
    await assert.rejects(() => service.refundOrder(order.out_trade_no, { amount: '1.005' }), { status: 400 })
    // Reject exceeding paid amount
    await assert.rejects(() => service.refundOrder(order.out_trade_no, { amount: '5.01' }), { status: 400 })

    // Partial refund 2.00 -> PARTIALLY_REFUNDED
    const r1 = await service.refundOrder(order.out_trade_no, { amount: '2.00', reason: '部分退' })
    assert.equal(r1.order.status, 'PARTIALLY_REFUNDED')
    assert.equal(r1.order.refunded_amount, '2.00')

    // Remaining refund (omitted amount) -> REFUNDED
    const r2 = await service.refundOrder(order.out_trade_no, {})
    assert.equal(r2.order.status, 'REFUNDED')
    assert.equal(r2.order.refunded_amount, '5.00')

    // Invalid calendar date & invalid billType
    await assert.rejects(() => service.billDownloadUrl({ billType: 'trade', billDate: '2026-02-30' }), { status: 400 })
    await assert.rejects(() => service.billDownloadUrl({ billType: 'other', billDate: '2026-10-01' }), { status: 400 })
    const validBill = await service.billDownloadUrl({ billType: 'signcustomer', billDate: '2026-10-01' })
    assert.equal(validBill.bill_download_url, 'https://example.com/bill.zip')

    // queryRefund requires both parameters
    await assert.rejects(() => service.queryRefund('', 'R1'), { status: 400 })
    await assert.rejects(() => service.queryRefund(order.out_trade_no, ''), { status: 400 })

    // adminOrders status filter allowlist
    await assert.rejects(() => service.adminOrders({ status: 'BOGUS' }), { status: 400 })
    const filtered = await service.adminOrders({ status: 'REFUNDED', limit: 10 })
    assert.equal(filtered.orders.length, 1)
  })
})
