import { describe, it, expect, beforeAll, afterAll } from 'vitest'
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

describe('Articles module', () => {
  let brandToken: string
  let brandId: string
  const createdPhotoIds: string[] = []
  const createdProductIds: string[] = []

  // Crée des photos non rattachées directement en base (l'upload est testé ailleurs)
  async function newPhotos(count: number, ownerBrandId = brandId) {
    const ids: string[] = []
    for (let i = 0; i < count; i++) {
      const photo = await prisma.photo.create({
        data: {
          brandId: ownerBrandId,
          url: `https://storage.test/article-test-${Date.now()}-${i}.jpg`,
          publicId: `test/${Date.now()}-${i}`,
        },
      })
      createdPhotoIds.push(photo.id)
      ids.push(photo.id)
    }
    return ids
  }

  function validBody(photoIds: string[]) {
    return {
      photoIds,
      name: 'Sweat zippé bleu délavé',
      category: 'T_SHIRTS',
      audience: 'UNISEX',
      description: 'Un sweat doux et durable.',
      materials: [
        { material: 'Coton bio', percent: 80 },
        { material: 'Lin', percent: 20 },
      ],
      madeBy: 'WORKSHOP_IN_FRANCE',
      madeIn: 'Paris',
      priceCents: 12000,
      stock: { XS: 0, S: 1, M: 2, L: 1, XL: 0 },
      preparationDelay: 'ONE_TO_THREE_DAYS',
      parcelSize: 'MEDIUM',
      hasCertified: true,
    }
  }

  async function create(body: object, token = brandToken) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/me/articles',
      headers: { authorization: `Bearer ${token}` },
      payload: body,
    })
    if (res.statusCode === 201) createdProductIds.push(res.json().data.id)
    return res
  }

  beforeAll(async () => {
    await app.ready()
    brandToken = await login('createur@crx.fr', 'password123') // compte du seed
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: 'createur@crx.fr' },
      include: { brand: true },
    })
    brandId = user.brand!.id
  })

  afterAll(async () => {
    await prisma.photo.deleteMany({ where: { id: { in: createdPhotoIds } } })
    await prisma.product.deleteMany({ where: { id: { in: createdProductIds } } })
    await app.close()
    await prisma.$disconnect()
  })

  it('creates a live article and fills the web site fields', async () => {
    const photoIds = await newPhotos(2)
    const res = await create(validBody(photoIds))

    expect(res.statusCode).toBe(201)
    const article = res.json().data
    expect(article).toMatchObject({
      name: 'Sweat zippé bleu délavé',
      status: 'live',
      priceCents: 12000,
      stockTotal: 4,
      salesCount: 0,
      isUnique: false,
      category: 'T_SHIRTS',
      madeBy: 'WORKSHOP_IN_FRANCE',
      preparationDelay: 'ONE_TO_THREE_DAYS',
      stock: { XS: 0, S: 1, M: 2, L: 1, XL: 0 },
    })
    expect(Object.keys(article.stock)).toEqual(['XS', 'S', 'M', 'L', 'XL'])
    expect(article.photos.map((p: any) => p.id)).toEqual(photoIds)
    expect(article.mainPhotoUrl).toBe(article.photos[0].url)

    const product = await prisma.product.findUniqueOrThrow({
      where: { id: article.id },
      include: { photos: true },
    })
    expect(product.price).toBe(120)
    expect(product.stock).toBe(4)
    expect(product.sizes).toEqual(['S', 'M', 'L'])
    expect(product.images).toEqual(article.photos.map((p: any) => p.url))
    expect(product.isActive).toBe(true)
    expect(product.category).toBe('T_SHIRTS')
    expect(product.certifiedAt).not.toBeNull()
    const positions = Object.fromEntries(product.photos.map((p) => [p.id, p.position]))
    expect(positions).toEqual({ [photoIds[0]]: 0, [photoIds[1]]: 1 })
  })

  it('lists my articles, filtered by status', async () => {
    const photoIds = await newPhotos(2)
    const created = (await create(validBody(photoIds))).json().data

    const all = await app.inject({
      method: 'GET',
      url: '/api/me/articles',
      headers: { authorization: `Bearer ${brandToken}` },
    })
    expect(all.statusCode).toBe(200)
    expect(all.json().data.some((a: any) => a.id === created.id)).toBe(true)

    const offline = await app.inject({
      method: 'GET',
      url: '/api/me/articles?status=offline',
      headers: { authorization: `Bearer ${brandToken}` },
    })
    expect(offline.statusCode).toBe(200)
    expect(offline.json().data.every((a: any) => a.status === 'offline')).toBe(true)
    expect(offline.json().data.some((a: any) => a.id === created.id)).toBe(false)
  })

  it('rejects an unknown status filter', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/me/articles?status=archived',
      headers: { authorization: `Bearer ${brandToken}` },
    })
    expect(res.statusCode).toBe(400)
  })

  it('rejects materials that do not total 100 %', async () => {
    const body = validBody(await newPhotos(2))
    body.materials = [{ material: 'Coton', percent: 90 }]
    const res = await create(body)
    expect(res.statusCode).toBe(400)
    expect(res.json().message).toMatch(/100 %/)
  })

  it('rejects an article with no stock', async () => {
    const body = validBody(await newPhotos(2))
    body.stock = { S: 0, M: 0 }
    const res = await create(body)
    expect(res.statusCode).toBe(400)
  })

  it('rejects a price above 10 000 €', async () => {
    const body = validBody(await newPhotos(2))
    body.priceCents = 1_000_001
    const res = await create(body)
    expect(res.statusCode).toBe(400)
  })

  it('rejects fewer than 2 photos', async () => {
    const res = await create(validBody(await newPhotos(1)))
    expect(res.statusCode).toBe(400)
  })

  it('rejects photos already attached to an article', async () => {
    const photoIds = await newPhotos(2)
    expect((await create(validBody(photoIds))).statusCode).toBe(201)

    const res = await create(validBody(photoIds))
    expect(res.statusCode).toBe(400)
    expect(res.json().message).toMatch(/Photos/)
  })

  it("rejects another brand's photos", async () => {
    const otherBrand = await prisma.brand.findFirst({ where: { id: { not: brandId } } })
    if (!otherBrand) return // le seed n'a qu'une marque
    const photoIds = await newPhotos(2, otherBrand.id)
    const res = await create(validBody(photoIds))
    expect(res.statusCode).toBe(400)
  })

  it.each([
    ['category', 'tShirts'],
    ['audience', 'unisex'],
    ['madeBy', 'workshopInFrance'],
    ['preparationDelay', 'oneToThreeDays'],
    ['parcelSize', 'medium'],
  ])('only accepts the database format for %s (camelCase is refused)', async (field, value) => {
    const body = { ...validBody(await newPhotos(2)), [field]: value }
    const res = await create(body)
    expect(res.statusCode).toBe(400)
  })

  it('requires the certification', async () => {
    const body = { ...validBody(await newPhotos(2)), hasCertified: false }
    const res = await create(body)
    expect(res.statusCode).toBe(400)
  })

  it('requires authentication', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/me/articles' })
    expect(res.statusCode).toBe(401)
  })

  it('refuses consumers', async () => {
    const email = `consumer-articles-${Date.now()}@crx.fr`
    await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email, password: 'password123', role: 'CONSUMER' },
    })
    const consumerToken = await login(email, 'password123')

    const res = await app.inject({
      method: 'GET',
      url: '/api/me/articles',
      headers: { authorization: `Bearer ${consumerToken}` },
    })
    expect(res.statusCode).toBe(403)
  })
})
