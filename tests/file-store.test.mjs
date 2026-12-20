import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { createFileStore } from '../server/lib/store.mjs'

function makeOrder(id, extra = {}) {
  const now = new Date().toISOString()
  return {
    out_trade_no: id,
    amount: '5.00',
    subject: '定金',
    status: 'PENDING',
    buyer: { name: '测试', contact: '13800001111', type: '网站 / 官网', remark: '' },
    refunds: [],
    events: [],
    created_at: now,
    updated_at: now,
    ...extra,
  }
}

describe('server/lib/store.mjs crash recovery, clone isolation & concurrency', () => {
  it('writes atomically, maintains .bak, recovers from corrupt or missing primary, and cleans stale .tmp files', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sakimu-store-'))
    try {
      await fs.writeFile(path.join(dir, 'orders.json.99999.tmp'), 'stale', 'utf8')

      const store1 = createFileStore({ dataDir: dir })
      await store1.createOrder(makeOrder('SM1'))
      await store1.createOrder(makeOrder('SM2'))

      // Stale temp should be cleaned up and .bak should exist after second write
      const entries = await fs.readdir(dir)
      assert.ok(!entries.includes('orders.json.99999.tmp'))
      assert.ok(entries.includes('orders.json'))
      assert.ok(entries.includes('orders.json.bak'))

      // Corrupt primary -> new store instance must quarantine primary and recover from .bak
      await fs.writeFile(path.join(dir, 'orders.json'), '{truncated-corrupt', 'utf8')
      const store2 = createFileStore({ dataDir: dir })
      const recovered = await store2.getOrder('SM1')
      assert.equal(recovered?.out_trade_no, 'SM1')
      const afterQuarantine = await fs.readdir(dir)
      assert.ok(afterQuarantine.some((name) => name.startsWith('orders.json.corrupt.')))

      // Missing primary with valid .bak -> recovers cleanly
      await fs.unlink(path.join(dir, 'orders.json')).catch(() => undefined)
      const store3 = createFileStore({ dataDir: dir })
      assert.equal((await store3.getOrder('SM1'))?.out_trade_no, 'SM1')

      // Double corrupt (both primary & .bak corrupt) -> quarantines both & returns empty store cleanly
      await fs.writeFile(path.join(dir, 'orders.json'), 'bad-primary', 'utf8')
      await fs.writeFile(path.join(dir, 'orders.json.bak'), 'bad-backup', 'utf8')
      const store4 = createFileStore({ dataDir: dir })
      assert.equal(await store4.getOrder('SM1'), null)
      assert.equal((await store4.stats()).total, 0)
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('serializes concurrent writes without lost updates and isolates returned clones from in-memory cache', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sakimu-store-race-'))
    try {
      const store = createFileStore({ dataDir: dir })

      // 12 concurrent order creations on cold start
      await Promise.all(
        Array.from({ length: 12 }, (_, idx) =>
          store.createOrder(makeOrder(`SM_CONC_${String(idx).padStart(2, '0')}`)),
        ),
      )

      // 10 concurrent updates to the same order (must accumulate all 10 events without lost updates)
      await Promise.all(
        Array.from({ length: 10 }, (_, idx) =>
          store.updateOrder('SM_CONC_00', (draft) => {
            draft.events.push({ type: `ev-${idx}` })
            return draft
          }),
        ),
      )

      const fetched = await store.getOrder('SM_CONC_00')
      assert.equal(fetched.events.length, 10)

      // Mutating returned clone must NOT corrupt cached order
      fetched.status = 'TAMPERED'
      fetched.events.push({ type: 'rogue' })
      const fresh = await store.getOrder('SM_CONC_00')
      assert.equal(fresh.status, 'PENDING')
      assert.equal(fresh.events.length, 10)

      // Reload from disk in a brand-new instance -> all 12 orders & 10 events durable
      const reloaded = createFileStore({ dataDir: dir })
      assert.equal((await reloaded.stats()).total, 12)
      assert.equal((await reloaded.getOrder('SM_CONC_00')).events.length, 10)
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
})
