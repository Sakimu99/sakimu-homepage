/**
 * 文件版订单存储：单个 JSON 文件 + 串行写入 + fsync 原子替换 + .bak 崩溃恢复。
 * 与 Cloudflare KV 版（shared/store-kv.js）实现同一套接口，供本地/自建服务器使用。
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { config } from '../config.mjs'

function isValidDb(parsed) {
  return Boolean(
    parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      parsed.orders &&
      typeof parsed.orders === 'object' &&
      !Array.isArray(parsed.orders),
  )
}

export function createFileStore({ dataDir = config.dataDir } = {}) {
  const file = path.join(dataDir, 'orders.json')
  const backupFile = `${file}.bak`
  const EMPTY = () => ({ version: 1, updated_at: null, orders: {} })

  let cache = null
  let loadPromise = null
  let tail = Promise.resolve()
  let writeSeq = 0

  /** 串行执行，避免并发写坏文件或丢更新 */
  function withLock(task) {
    const run = tail.then(task, task)
    tail = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  async function quarantine(target) {
    const dest = `${target}.corrupt.${Date.now()}`
    try {
      await fs.rename(target, dest)
    } catch {
      /* 文件可能已被移除，忽略 */
    }
  }

  async function cleanupStaleTemps() {
    try {
      const entries = await fs.readdir(dataDir)
      await Promise.all(
        entries
          .filter((name) => name.startsWith('orders.json.') && name.endsWith('.tmp'))
          .map((name) => fs.unlink(path.join(dataDir, name)).catch(() => undefined)),
      )
    } catch {
      /* 目录尚不存在时忽略 */
    }
  }

  async function tryReadDb(target) {
    let raw
    try {
      raw = await fs.readFile(target, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') return { status: 'missing' }
      throw error
    }
    try {
      const parsed = JSON.parse(raw)
      if (isValidDb(parsed)) return { status: 'ok', data: parsed }
      return { status: 'corrupt' }
    } catch {
      return { status: 'corrupt' }
    }
  }

  async function loadFromDisk() {
    await cleanupStaleTemps()

    const primary = await tryReadDb(file)
    if (primary.status === 'ok') return primary.data

    if (primary.status === 'corrupt') {
      await quarantine(file)
    }

    const backup = await tryReadDb(backupFile)
    if (backup.status === 'ok') {
      return backup.data
    }
    if (backup.status === 'corrupt') {
      await quarantine(backupFile)
    }

    return EMPTY()
  }

  async function load() {
    if (cache) return cache
    if (!loadPromise) {
      loadPromise = loadFromDisk()
        .then((db) => {
          cache = db
          return db
        })
        .finally(() => {
          loadPromise = null
        })
    }
    return loadPromise
  }

  async function persist(snapshot) {
    await fs.mkdir(dataDir, { recursive: true })
    snapshot.updated_at = new Date().toISOString()
    const payload = JSON.stringify(snapshot, null, 2)
    writeSeq += 1
    const temp = `${file}.${process.pid}.${writeSeq}.tmp`

    let handle
    try {
      handle = await fs.open(temp, 'w')
      await handle.writeFile(payload, 'utf8')
      await handle.sync()
      await handle.close()
      handle = null

      // 保留上一份可用主文件作为 .bak，供异常断电/损坏时恢复
      try {
        await fs.copyFile(file, backupFile)
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error
      }

      await fs.rename(temp, file)
    } catch (error) {
      if (handle) await handle.close().catch(() => undefined)
      await fs.unlink(temp).catch(() => undefined)
      throw error
    }
  }

  return {
    async createOrder(order) {
      return withLock(async () => {
        const db = await load()
        if (db.orders[order.out_trade_no]) throw new Error('订单号重复')
        const stored = structuredClone(order)
        db.orders[order.out_trade_no] = stored
        try {
          await persist(db)
        } catch (error) {
          delete db.orders[order.out_trade_no]
          throw error
        }
        return structuredClone(stored)
      })
    },

    async getOrder(outTradeNo) {
      const db = await load()
      const order = db.orders[outTradeNo]
      return order ? structuredClone(order) : null
    },

    async updateOrder(outTradeNo, mutate) {
      return withLock(async () => {
        const db = await load()
        const prev = db.orders[outTradeNo]
        if (!prev) return null
        const draft = structuredClone(prev)
        const next = typeof mutate === 'function' ? mutate(draft) : { ...draft, ...mutate }
        next.updated_at = new Date().toISOString()
        db.orders[outTradeNo] = next
        try {
          await persist(db)
        } catch (error) {
          db.orders[outTradeNo] = prev
          throw error
        }
        return structuredClone(next)
      })
    },

    async listOrders({ status, limit = 100 } = {}) {
      const db = await load()
      const all = Object.values(db.orders)
        .filter((order) => (status ? order.status === status : true))
        .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
      return all.slice(0, Math.max(1, Math.min(limit, 500))).map((order) => structuredClone(order))
    },

    async stats() {
      const db = await load()
      const all = Object.values(db.orders)
      const paid = all.filter((order) => order.status === 'PAID' || order.status === 'PARTIALLY_REFUNDED')
      return {
        total: all.length,
        pending: all.filter((order) => order.status === 'PENDING').length,
        paid: paid.length,
        closed: all.filter((order) => order.status === 'CLOSED').length,
        refunded: all.filter((order) => order.status === 'REFUNDED').length,
        total_paid_amount: paid.reduce((sum, order) => sum + Number(order.amount || 0), 0).toFixed(2),
      }
    },
  }
}
