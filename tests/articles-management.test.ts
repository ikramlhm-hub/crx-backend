import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { buildApp } from '../src/app'
import { prisma } from '../src/lib/prisma'

const app = buildApp()
const runId = Date.now()

async function login(email: string, password: string) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { email, password },
  })
  return res.json().data.accessToken as string
}

describe('Articles management (detail, edit, status, delete)', () => {
  let brandToken: string
  let brandId: string
  let otherBrandId: string
  let consumerId: string
  const photoIds: string[] = []
  const productIds: string[] = []
  const orderIds: string[] = []
  const createdEmails: string[] = []

  async function register(role: 'BRAND' | 'CONSUMER', label: string) {
    const email = `mgmt-${label}-${runId}@crx.fr`
    createdEmails.push(email)
    await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email, password: 'password123', role },
    })
    return prisma.user.findUniqueOrThrow({ where: { email }, include: { brand: true } })
  }

  // Photos non rattachées, créées directement en base (l'upload est testé ailleurs)
  async function newPhotos(count: number, ownerBrandId = brandId) {
    const ids: string[] = []
    for (let i = 0; i < count; i++) {
      const photo = await prisma.photo.create({
        data: {
          brandId: ownerBrandId,
          url: `https://storage.test/mgmt-${runId}-${photoIds.length}.jpg`,
          publicId: `test/mgmt-${runId}-${photoIds.length}`,
        },
      })
      photoIds.push(photo.id)
      ids.push(photo.id)
    }
    return ids
  }

  function call(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object, token = brandToken) {
    return app.inject({
      method,
      url: `/api${url}`,
      headers: { authorization: `Bearer ${token}` },
      ...(payload && { payload }),
    })
  }

  // Crée un article via l'API et renvoie sa représentation
  async function createArticle(overrides: Record<string, unknown> = {}) {
    const res = await call('POST', '/me/articles', {
      photoIds: await newPhotos(2),
      name: 'Article de test',
      category: 'JACKETS',
      audience: 'UNISEX',
      description: 'Description de départ',
      materials: [{ material: 'Coton', percent: 100 }],
      madeBy: 'ME',
      madeIn: 'Paris',
      priceCents: 10000,
      stock: { S: 1, M: 2 },
      preparationDelay: 'ONE_TO_THREE_DAYS',
      parcelSize: 'SMALL',
      hasCertified: true,
      ...overrides,
    })
    expect(res.statusCode).toBe(201)
    productIds.push(res.json().data.id)
    return res.json().data
  }

  // Commande contenant l'article, dans l'état voulu
  async function orderArticle(articleId: string, status: 'PENDING' | 'CONFIRMED' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED') {
    const order = await prisma.order.create({
      data: {
        userId: consumerId,
        status,
        total: 100,
        address: { line1: 'test' },
        items: { create: [{ productId: articleId, quantity: 1, price: 100 }] },
      },
    })
    orderIds.push(order.id)
    return order
  }

  beforeAll(async () => {
    await app.ready()
    brandToken = await login('createur@crx.fr', 'password123') // compte du seed
    const seedUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'createur@crx.fr' },
      include: { brand: true },
    })
    brandId = seedUser.brand!.id

    const other = await register('BRAND', 'other')
    otherBrandId = other.brand!.id
    consumerId = (await register('CONSUMER', 'buyer')).id
  })

  afterAll(async () => {
    await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } })
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } })
    await prisma.photo.deleteMany({ where: { id: { in: photoIds } } })
    await prisma.product.deleteMany({ where: { id: { in: productIds } } })
    const users = await prisma.user.findMany({ where: { email: { in: createdEmails } } })
    const userIds = users.map((u) => u.id)
    await prisma.refreshToken.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.brand.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    await app.close()
    await prisma.$disconnect()
  })

  describe('GET /me/articles/:id', () => {
    it('returns one article with all its fields', async () => {
      const created = await createArticle()
      const res = await call('GET', `/me/articles/${created.id}`)

      expect(res.statusCode).toBe(200)
      expect(res.json().data).toEqual(created)
      expect(res.json().data).toMatchObject({
        name: 'Article de test',
        status: 'live',
        category: 'JACKETS',
        priceCents: 10000,
        stock: { S: 1, M: 2 },
      })
    })

    it('returns 404 for an unknown article', async () => {
      const res = await call('GET', '/me/articles/unknown-id')
      expect(res.statusCode).toBe(404)
      expect(res.json().message).toBe('Article introuvable')
    })

    it("returns 404 for another brand's article", async () => {
      const foreign = await prisma.product.create({
        data: { brandId: otherBrandId, name: 'Autre marque', price: 10, stock: 1 },
      })
      productIds.push(foreign.id)

      expect((await call('GET', `/me/articles/${foreign.id}`)).statusCode).toBe(404)
    })

    it('requires authentication and the BRAND role', async () => {
      const created = await createArticle()
      const noToken = await app.inject({ method: 'GET', url: `/api/me/articles/${created.id}` })
      expect(noToken.statusCode).toBe(401)

      const consumerToken = await login(`mgmt-buyer-${runId}@crx.fr`, 'password123')
      expect((await call('GET', `/me/articles/${created.id}`, undefined, consumerToken)).statusCode).toBe(403)
    })
  })

  describe('PATCH /me/articles/:id', () => {
    it('updates only the fields sent', async () => {
      const created = await createArticle()
      const res = await call('PATCH', `/me/articles/${created.id}`, {
        name: '  Nouveau nom  ',
        priceCents: 15990,
        category: 'COATS',
      })

      expect(res.statusCode).toBe(200)
      const article = res.json().data
      expect(article).toMatchObject({
        name: 'Nouveau nom',
        priceCents: 15990,
        category: 'COATS',
        // inchangés
        audience: 'UNISEX',
        madeIn: 'Paris',
        stock: { S: 1, M: 2 },
        description: 'Description de départ',
      })
      expect(article.photos).toEqual(created.photos)

      const product = await prisma.product.findUniqueOrThrow({ where: { id: created.id } })
      expect(product.price).toBe(159.9)
      expect(product.name).toBe('Nouveau nom')
    })

    it('keeps the web site fields in sync with the stock', async () => {
      const created = await createArticle()
      const res = await call('PATCH', `/me/articles/${created.id}`, { stock: { XL: 3, XS: 0, S: 2 } })

      expect(res.statusCode).toBe(200)
      expect(Object.keys(res.json().data.stock)).toEqual(['XS', 'S', 'XL']) // ordre XS → TU, M retiré
      expect(res.json().data.stockTotal).toBe(5)

      const product = await prisma.product.findUniqueOrThrow({ where: { id: created.id } })
      expect(product.stock).toBe(5)
      expect(product.sizes).toEqual(['S', 'XL'])
    })

    it('allows setting the stock to zero (sold out)', async () => {
      const created = await createArticle()
      const res = await call('PATCH', `/me/articles/${created.id}`, { stock: { S: 0, M: 0 } })

      expect(res.statusCode).toBe(200)
      expect(res.json().data).toMatchObject({ stockTotal: 0, isUnique: false })
      const product = await prisma.product.findUniqueOrThrow({ where: { id: created.id } })
      expect(product.sizes).toEqual([])
    })

    it('clears the description with an empty string', async () => {
      const created = await createArticle()
      const res = await call('PATCH', `/me/articles/${created.id}`, { description: '' })
      expect(res.statusCode).toBe(200)
      expect(res.json().data.description).toBeNull()
    })

    it('replaces the photos: keeps, adds, reorders and deletes the removed ones', async () => {
      const created = await createArticle()
      const [keep, drop] = created.photos.map((p: any) => p.id) as string[]
      const [added] = await newPhotos(1)

      const res = await call('PATCH', `/me/articles/${created.id}`, { photoIds: [added, keep] })
      expect(res.statusCode).toBe(200)
      expect(res.json().data.photos.map((p: any) => p.id)).toEqual([added, keep])
      expect(res.json().data.mainPhotoUrl).toBe(res.json().data.photos[0].url)

      expect(await prisma.photo.findUnique({ where: { id: drop } })).toBeNull()
      const product = await prisma.product.findUniqueOrThrow({
        where: { id: created.id },
        include: { photos: { orderBy: { position: 'asc' } } },
      })
      expect(product.photos.map((p) => [p.id, p.position])).toEqual([[added, 0], [keep, 1]])
      expect(product.images).toEqual(product.photos.map((p) => p.url))
    })

    it("refuses photos that belong to another brand or another article", async () => {
      const created = await createArticle()
      const other = await createArticle()
      const foreignPhotos = await newPhotos(2, otherBrandId)

      const foreign = await call('PATCH', `/me/articles/${created.id}`, { photoIds: foreignPhotos })
      expect(foreign.statusCode).toBe(400)

      const taken = await call('PATCH', `/me/articles/${created.id}`, {
        photoIds: [created.photos[0].id, other.photos[0].id],
      })
      expect(taken.statusCode).toBe(400)

      // rien n'a changé
      const after = await call('GET', `/me/articles/${created.id}`)
      expect(after.json().data.photos).toEqual(created.photos)
    })

    it('refuses fewer than 2 photos and duplicates', async () => {
      const created = await createArticle()
      const [first] = created.photos.map((p: any) => p.id)
      expect((await call('PATCH', `/me/articles/${created.id}`, { photoIds: [first] })).statusCode).toBe(400)
      expect((await call('PATCH', `/me/articles/${created.id}`, { photoIds: [first, first] })).statusCode).toBe(400)
    })

    it.each([
      ['materials that do not total 100 %', { materials: [{ material: 'Coton', percent: 90 }] }],
      ['a price above 10 000 €', { priceCents: 1_000_001 }],
      ['a price of 0', { priceCents: 0 }],
      ['an empty body', {}],
      ['a camelCase enum', { category: 'tShirts' }],
      ['an unknown size', { stock: { XXL: 1 } }],
      ['a name that is too long', { name: 'x'.repeat(101) }],
    ])('rejects %s', async (_label, payload) => {
      const created = await createArticle()
      const res = await call('PATCH', `/me/articles/${created.id}`, payload)
      expect(res.statusCode).toBe(400)
    })

    it("returns 404 for another brand's article and leaves it untouched", async () => {
      const foreign = await prisma.product.create({
        data: { brandId: otherBrandId, name: 'Autre marque', price: 10, stock: 1 },
      })
      productIds.push(foreign.id)

      const res = await call('PATCH', `/me/articles/${foreign.id}`, { name: 'Piraté' })
      expect(res.statusCode).toBe(404)
      expect((await prisma.product.findUniqueOrThrow({ where: { id: foreign.id } })).name).toBe('Autre marque')
    })
  })

  describe('PATCH /me/articles/:id/status', () => {
    it('puts an article offline and back online', async () => {
      const created = await createArticle()

      const off = await call('PATCH', `/me/articles/${created.id}/status`, { status: 'offline' })
      expect(off.statusCode).toBe(200)
      expect(off.json().data.status).toBe('offline')

      const offlineList = await call('GET', '/me/articles?status=offline')
      expect(offlineList.json().data.some((a: any) => a.id === created.id)).toBe(true)

      // masqué du site web
      const publicProducts = await app.inject({ method: 'GET', url: '/api/products' })
      expect(publicProducts.json().data.some((p: any) => p.id === created.id)).toBe(false)

      const on = await call('PATCH', `/me/articles/${created.id}/status`, { status: 'live' })
      expect(on.json().data.status).toBe('live')
      const publicAgain = await app.inject({ method: 'GET', url: '/api/products' })
      expect(publicAgain.json().data.some((p: any) => p.id === created.id)).toBe(true)
    })

    it.each([
      ['an unknown status', { status: 'archived' }],
      ['a missing status', {}],
    ])('rejects %s', async (_label, payload) => {
      const created = await createArticle()
      expect((await call('PATCH', `/me/articles/${created.id}/status`, payload)).statusCode).toBe(400)
    })

    it('returns 404 for an unknown article', async () => {
      expect((await call('PATCH', '/me/articles/unknown-id/status', { status: 'offline' })).statusCode).toBe(404)
    })
  })

  describe('DELETE /me/articles/:id', () => {
    it('deletes the article and its photos', async () => {
      const created = await createArticle()
      const res = await call('DELETE', `/me/articles/${created.id}`)

      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ success: true, message: 'Article supprimé' })
      expect(await prisma.product.findUnique({ where: { id: created.id } })).toBeNull()
      expect(await prisma.photo.count({ where: { id: { in: created.photos.map((p: any) => p.id) } } })).toBe(0)
      expect((await call('GET', `/me/articles/${created.id}`)).statusCode).toBe(404)
    })

    it.each(['PENDING', 'CONFIRMED', 'SHIPPED'] as const)('refuses while an order is %s', async (status) => {
      const created = await createArticle()
      await orderArticle(created.id, status)

      const res = await call('DELETE', `/me/articles/${created.id}`)
      expect(res.statusCode).toBe(409)
      expect(res.json().message).toMatch(/commandes en cours/)
      expect(await prisma.product.findUnique({ where: { id: created.id } })).not.toBeNull()
    })

    it('refuses an article that was ordered before, even if the order is closed', async () => {
      const created = await createArticle()
      await orderArticle(created.id, 'DELIVERED')

      const res = await call('DELETE', `/me/articles/${created.id}`)
      expect(res.statusCode).toBe(409)
      expect(res.json().message).toMatch(/hors ligne/)
      const still = await prisma.product.findUnique({ where: { id: created.id }, include: { photos: true } })
      expect(still).not.toBeNull()
      expect(still!.photos).toHaveLength(2) // les photos n'ont pas été supprimées

      // la solution proposée fonctionne
      const off = await call('PATCH', `/me/articles/${created.id}/status`, { status: 'offline' })
      expect(off.statusCode).toBe(200)
    })

    it("returns 404 for another brand's article and leaves it", async () => {
      const foreign = await prisma.product.create({
        data: { brandId: otherBrandId, name: 'Autre marque', price: 10, stock: 1 },
      })
      productIds.push(foreign.id)

      expect((await call('DELETE', `/me/articles/${foreign.id}`)).statusCode).toBe(404)
      expect(await prisma.product.findUnique({ where: { id: foreign.id } })).not.toBeNull()
    })

    it('requires authentication', async () => {
      const created = await createArticle()
      const res = await app.inject({ method: 'DELETE', url: `/api/me/articles/${created.id}` })
      expect(res.statusCode).toBe(401)
    })
  })
})
