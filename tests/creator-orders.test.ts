import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { OrderStatus } from '@prisma/client'
import { buildApp } from '../src/app'
import { prisma } from '../src/lib/prisma'

const app = buildApp()

async function login(email: string, password: string) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { email, password },
  })
  return res.json().data.accessToken as string
}

function auth(token: string) {
  return { authorization: `Bearer ${token}` }
}

describe('Creator orders (/me/orders)', () => {
  const createdEmails: string[] = []
  const orderIds: string[] = []

  let brandToken: string
  let otherBrandToken: string
  let consumerToken: string
  let consumerId: string
  let productId: string
  let productPrice: number

  async function register(role: 'BRAND' | 'CONSUMER', label: string) {
    const email = `${label}-${Date.now()}@crx.fr`
    createdEmails.push(email)
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email, password: 'password123', role },
    })
    expect(res.statusCode).toBe(201)
    return email
  }

  async function makeOrder(
    status: OrderStatus,
    extra: { createdAt?: Date; delivery?: 'RELAY_POINT' | 'HOME' } = {},
  ) {
    const order = await prisma.order.create({
      data: {
        userId: consumerId,
        status,
        total: productPrice * 2,
        address: { street: '1 rue Test', city: 'Paris', zipCode: '75011', country: 'FR' },
        delivery: extra.delivery ?? 'RELAY_POINT',
        ...(extra.createdAt ? { createdAt: extra.createdAt } : {}),
        items: { create: [{ productId, quantity: 2, price: productPrice, size: 'M' }] },
      },
    })
    orderIds.push(order.id)
    return order
  }

  const listOrders = (token: string, query = '') =>
    app.inject({ method: 'GET', url: `/api/me/orders${query}`, headers: auth(token) })

  beforeAll(async () => {
    await app.ready()

    const brandUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'createur@crx.fr' },
      include: { brand: true },
    })
    const product = await prisma.product.findFirstOrThrow({
      where: { brandId: brandUser.brand!.id, isActive: true },
    })
    productId = product.id
    productPrice = product.price

    brandToken = await login('createur@crx.fr', 'password123')

    const consumerEmail = await register('CONSUMER', 'orders-consumer')
    consumerToken = await login(consumerEmail, 'password123')
    consumerId = (await prisma.user.findUniqueOrThrow({ where: { email: consumerEmail } })).id

    const otherEmail = await register('BRAND', 'orders-otherbrand')
    otherBrandToken = await login(otherEmail, 'password123')
  })

  afterAll(async () => {
    await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } })
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } })
    const users = await prisma.user.findMany({ where: { email: { in: createdEmails } } })
    const userIds = users.map((u) => u.id)
    await prisma.refreshToken.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.brand.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    await app.close()
    await prisma.$disconnect()
  })

  describe('GET /me/orders', () => {
    it('requires authentication', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/me/orders' })
      expect(res.statusCode).toBe(401)
    })

    it('is forbidden to consumers', async () => {
      const res = await listOrders(consumerToken)
      expect(res.statusCode).toBe(403)
    })

    it('rejects an unknown status', async () => {
      const res = await listOrders(brandToken, '?status=nope')
      expect(res.statusCode).toBe(400)
    })

    it('maps db statuses to app statuses and filters by tab', async () => {
      const toShip = await makeOrder('CONFIRMED')
      const shipped = await makeOrder('SHIPPED')
      const delivered = await makeOrder('DELIVERED')
      const pending = await makeOrder('PENDING')
      const cancelled = await makeOrder('CANCELLED')

      const all = await listOrders(brandToken, '?limit=50')
      expect(all.statusCode).toBe(200)
      const body = all.json()
      expect(body.success).toBe(true)
      const byId = new Map<string, any>(body.data.map((o: any) => [o.id, o]))

      expect(byId.get(toShip.id).status).toBe('toShip')
      expect(byId.get(shipped.id).status).toBe('shipped')
      expect(byId.get(delivered.id).status).toBe('delivered')
      // Non payées / annulées : invisibles dans l'app créateur
      expect(byId.has(pending.id)).toBe(false)
      expect(byId.has(cancelled.id)).toBe(false)

      const tab = await listOrders(brandToken, '?status=delivered&limit=50')
      const tabIds = tab.json().data.map((o: any) => o.id)
      expect(tabIds).toContain(delivered.id)
      expect(tabIds).not.toContain(toShip.id)
    })

    it('returns raw fields: cents, size, buyer initial, delivery, shipBefore', async () => {
      const order = await makeOrder('CONFIRMED', { delivery: 'HOME' })
      await prisma.user.update({
        where: { id: consumerId },
        data: { firstName: 'Rayan', lastName: 'benali' },
      })

      const res = await listOrders(brandToken, '?status=toShip&limit=50')
      const item = res.json().data.find((o: any) => o.id === order.id)

      expect(item.number).toEqual(expect.any(Number))
      expect(item.size).toBe('M')
      expect(item.quantity).toBe(2)
      expect(item.buyer).toEqual({ firstName: 'Rayan', lastInitial: 'B' })
      expect(item.delivery).toBe('home')
      expect(item.amountCents).toBe(Math.round(productPrice * 100) * 2)
      expect(item.article.id).toBe(productId)
      expect(item.shipBefore).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(item.preorder).toBeNull()
      expect(item.shippedAt).toBeNull()
    })

    it('flags an old toShip order as urgent and a fresh one as not', async () => {
      const old = await makeOrder('CONFIRMED', { createdAt: new Date(Date.now() - 30 * 86400000) })
      const fresh = await makeOrder('CONFIRMED')

      const res = await listOrders(brandToken, '?status=toShip&limit=50')
      const byId = new Map<string, any>(res.json().data.map((o: any) => [o.id, o]))
      expect(byId.get(old.id).isUrgent).toBe(true)
      expect(byId.get(fresh.id).isUrgent).toBe(false)
    })

    it('paginates with a cursor without gaps or duplicates', async () => {
      const mine = [
        await makeOrder('SHIPPED'),
        await makeOrder('SHIPPED'),
        await makeOrder('SHIPPED'),
      ].map((o) => o.id)

      const seen: string[] = []
      let cursor: string | null = null
      let pages = 0
      do {
        const res = await listOrders(brandToken, `?status=shipped&limit=2${cursor ? `&cursor=${cursor}` : ''}`)
        expect(res.statusCode).toBe(200)
        const body = res.json()
        expect(body.data.length).toBeLessThanOrEqual(2)
        seen.push(...body.data.map((o: any) => o.id))
        cursor = body.nextCursor
        pages++
      } while (cursor && pages < 100)

      expect(new Set(seen).size).toBe(seen.length)
      for (const id of mine) expect(seen).toContain(id)
    })

    it('returns counts per tab independent of the filter', async () => {
      const res = await listOrders(brandToken, '?status=shipped&limit=1')
      const { counts } = res.json().meta
      expect(counts.toShip).toBeGreaterThanOrEqual(1)
      expect(counts.shipped).toBeGreaterThanOrEqual(1)
      expect(counts.delivered).toBeGreaterThanOrEqual(1)
      expect(counts.inProduction).toBe(0)
    })

    it('returns an empty list for inProduction (pre-orders not built yet)', async () => {
      const res = await listOrders(brandToken, '?status=inProduction')
      expect(res.statusCode).toBe(200)
      expect(res.json().data).toEqual([])
      expect(res.json().nextCursor).toBeNull()
    })

    it("does not leak another brand's orders", async () => {
      const mine = await makeOrder('CONFIRMED')
      const res = await listOrders(otherBrandToken, '?limit=50')
      expect(res.statusCode).toBe(200)
      expect(res.json().data.map((o: any) => o.id)).not.toContain(mine.id)
    })
  })

  describe('GET /me/orders/:id', () => {
    it('returns the full detail with address, items, tracking and history', async () => {
      const order = await makeOrder('CONFIRMED')
      const res = await app.inject({
        method: 'GET',
        url: `/api/me/orders/${order.id}`,
        headers: auth(brandToken),
      })
      expect(res.statusCode).toBe(200)
      const data = res.json().data
      expect(data.id).toBe(order.id)
      expect(data.address).toMatchObject({ city: 'Paris', zipCode: '75011' })
      expect(data.items).toHaveLength(1)
      expect(data.items[0]).toMatchObject({ articleId: productId, size: 'M', quantity: 2 })
      expect(data.tracking).toEqual({ carrier: null, trackingNumber: null })
      expect(data.history.map((h: any) => h.status)).toEqual(['paid'])
    })

    it('404s on an order of another brand', async () => {
      const order = await makeOrder('CONFIRMED')
      const res = await app.inject({
        method: 'GET',
        url: `/api/me/orders/${order.id}`,
        headers: auth(otherBrandToken),
      })
      expect(res.statusCode).toBe(404)
    })

    it('404s on a pending order and on an unknown id', async () => {
      const pending = await makeOrder('PENDING')
      const a = await app.inject({ method: 'GET', url: `/api/me/orders/${pending.id}`, headers: auth(brandToken) })
      expect(a.statusCode).toBe(404)
      const b = await app.inject({ method: 'GET', url: '/api/me/orders/nope', headers: auth(brandToken) })
      expect(b.statusCode).toBe(404)
    })
  })

  describe('PATCH /orders/:id/status (admin) keeps the creator dates in sync', () => {
    let adminToken: string

    beforeAll(async () => {
      const email = `orders-admin-${Date.now()}@crx.fr`
      createdEmails.push(email)
      await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: { email, password: 'password123', role: 'CONSUMER' },
      })
      await prisma.user.update({ where: { email }, data: { role: 'ADMIN' } })
      adminToken = await login(email, 'password123')
    })

    const setStatus = (id: string, status: string) =>
      app.inject({
        method: 'PATCH',
        url: `/api/orders/${id}/status`,
        headers: auth(adminToken),
        payload: { status },
      })

    it('sets deliveredAt (and shippedAt if missing) on DELIVERED', async () => {
      const order = await makeOrder('CONFIRMED')
      expect((await setStatus(order.id, 'DELIVERED')).statusCode).toBe(200)

      const res = await app.inject({
        method: 'GET',
        url: `/api/me/orders/${order.id}`,
        headers: auth(brandToken),
      })
      const data = res.json().data
      expect(data.status).toBe('delivered')
      expect(data.deliveredAt).toEqual(expect.any(String))
      expect(data.shippedAt).toEqual(expect.any(String))
      expect(data.history.map((h: any) => h.status)).toEqual(['paid', 'shipped', 'delivered'])
    })

    it('does not overwrite the creator shipping date when delivered later', async () => {
      const order = await makeOrder('CONFIRMED')
      const shipped = await app.inject({
        method: 'POST',
        url: `/api/me/orders/${order.id}/ship`,
        headers: auth(brandToken),
        payload: { carrier: 'Colissimo', trackingNumber: 'KEEP123' },
      })
      const shippedAt = shipped.json().data.shippedAt

      await setStatus(order.id, 'DELIVERED')
      const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
      expect(row.shippedAt!.toISOString()).toBe(shippedAt)
      expect(row.deliveredAt).not.toBeNull()
    })
  })

  describe('POST /me/orders/:id/ship', () => {
    const ship = (token: string, id: string, payload: unknown) =>
      app.inject({
        method: 'POST',
        url: `/api/me/orders/${id}/ship`,
        headers: auth(token),
        payload: payload as any,
      })

    it('marks a toShip order as shipped and returns 200', async () => {
      const order = await makeOrder('CONFIRMED')
      const res = await ship(brandToken, order.id, { carrier: ' Colissimo ', trackingNumber: '6A12345678901' })

      expect(res.statusCode).toBe(200)
      const data = res.json().data
      expect(data.status).toBe('shipped')
      expect(data.tracking).toEqual({ carrier: 'Colissimo', trackingNumber: '6A12345678901' })
      expect(data.shippedAt).toEqual(expect.any(String))
      expect(data.history.map((h: any) => h.status)).toEqual(['paid', 'shipped'])

      const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
      expect(row.status).toBe('SHIPPED')
    })

    it('refuses to ship twice (409)', async () => {
      const order = await makeOrder('CONFIRMED')
      const first = await ship(brandToken, order.id, { carrier: 'Colissimo', trackingNumber: 'AAA111' })
      expect(first.statusCode).toBe(200)
      const second = await ship(brandToken, order.id, { carrier: 'Colissimo', trackingNumber: 'BBB222' })
      expect(second.statusCode).toBe(409)
    })

    it('refuses an already delivered order (409)', async () => {
      const order = await makeOrder('DELIVERED')
      const res = await ship(brandToken, order.id, { carrier: 'Colissimo', trackingNumber: 'AAA111' })
      expect(res.statusCode).toBe(409)
    })

    it('validates the body', async () => {
      const order = await makeOrder('CONFIRMED')
      expect((await ship(brandToken, order.id, { carrier: 'Colissimo' })).statusCode).toBe(400)
      expect((await ship(brandToken, order.id, { carrier: '   ', trackingNumber: 'X1' })).statusCode).toBe(400)

      const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
      expect(row.status).toBe('CONFIRMED')
    })

    it("404s when shipping another brand's order and leaves it untouched", async () => {
      const order = await makeOrder('CONFIRMED')
      const res = await ship(otherBrandToken, order.id, { carrier: 'Colissimo', trackingNumber: 'AAA111' })
      expect(res.statusCode).toBe(404)
      const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
      expect(row.status).toBe('CONFIRMED')
    })

    it('is forbidden to consumers', async () => {
      const order = await makeOrder('CONFIRMED')
      const res = await ship(consumerToken, order.id, { carrier: 'Colissimo', trackingNumber: 'AAA111' })
      expect(res.statusCode).toBe(403)
    })
  })
})
