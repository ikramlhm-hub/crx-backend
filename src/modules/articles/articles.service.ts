import {
  ArticleCategory,
  Audience,
  MadeBy,
  ParcelSize,
  PreparationDelay,
} from '@prisma/client'
import { prisma } from '../../lib/prisma'
import { ArticleStatus, SIZES, toArticle, toDbEnum } from './articles.mapper'

export const MAX_PRICE_CENTS = 1_000_000 // 10 000 €

export interface CreateArticleInput {
  photoIds: string[]
  name: string
  category: string
  audience: string
  description?: string
  materials: { material: string; percent: number }[]
  madeBy: string
  madeIn: string
  priceCents: number
  stock: Record<string, number>
  preparationDelay: string
  parcelSize: string
  hasCertified: boolean
}

async function getBrandId(userId: string) {
  const brand = await prisma.brand.findUnique({ where: { userId }, select: { id: true } })
  if (!brand) throw new Error('BRAND_NOT_FOUND')
  return brand.id
}

// Ventes par produit, hors commandes annulées
async function salesByProduct(productIds: string[]) {
  if (productIds.length === 0) return new Map<string, number>()

  const rows = await prisma.orderItem.groupBy({
    by: ['productId'],
    where: { productId: { in: productIds }, order: { status: { not: 'CANCELLED' } } },
    _sum: { quantity: true },
  })
  return new Map(rows.map((r) => [r.productId, r._sum.quantity ?? 0]))
}

export const articlesService = {

  async listMyArticles(userId: string, status?: ArticleStatus) {
    const brandId = await getBrandId(userId)

    const products = await prisma.product.findMany({
      where: {
        brandId,
        ...(status && { isActive: status === 'live' }),
      },
      include: { photos: true },
      orderBy: { createdAt: 'desc' },
    })

    const sales = await salesByProduct(products.map((p) => p.id))
    return products.map((p) => toArticle(p, sales.get(p.id) ?? 0))
  },

  async createArticle(userId: string, input: CreateArticleInput) {
    const brandId = await getBrandId(userId)

    if (!input.hasCertified) throw new Error('NOT_CERTIFIED')

    const materialsTotal = input.materials.reduce((sum, m) => sum + m.percent, 0)
    if (materialsTotal !== 100) throw new Error('MATERIALS_NOT_100')

    if (input.priceCents > MAX_PRICE_CENTS) throw new Error('PRICE_TOO_HIGH')

    // Tailles dans l'ordre XS → XL, en ignorant celles absentes
    const stockBySize: Record<string, number> = {}
    for (const size of SIZES) {
      if (input.stock[size] !== undefined) stockBySize[size] = input.stock[size]
    }
    const stockTotal = Object.values(stockBySize).reduce((sum, n) => sum + n, 0)
    if (stockTotal < 1) throw new Error('NO_STOCK')

    const photoIds = input.photoIds
    if (new Set(photoIds).size !== photoIds.length) throw new Error('INVALID_PHOTOS')

    const photos = await prisma.photo.findMany({
      where: { id: { in: photoIds }, brandId, productId: null },
    })
    if (photos.length !== photoIds.length) throw new Error('INVALID_PHOTOS')

    const urlById = new Map(photos.map((p) => [p.id, p.url]))

    const product = await prisma.$transaction(async (tx) => {
      const created = await tx.product.create({
        data: {
          brandId,
          name: input.name.trim(),
          description: input.description?.trim() || null,
          // Champs lus par le site web
          price: input.priceCents / 100,
          stock: stockTotal,
          sizes: Object.keys(stockBySize).filter((size) => stockBySize[size] > 0),
          images: photoIds.map((id) => urlById.get(id)!),
          isActive: true, // l'app publie directement
          // Champs article
          category: toDbEnum<ArticleCategory>(input.category),
          audience: toDbEnum<Audience>(input.audience),
          materials: input.materials.map((m) => ({ material: m.material.trim(), percent: m.percent })),
          madeBy: toDbEnum<MadeBy>(input.madeBy),
          madeIn: input.madeIn.trim(),
          stockBySize,
          preparationDelay: toDbEnum<PreparationDelay>(input.preparationDelay),
          parcelSize: toDbEnum<ParcelSize>(input.parcelSize),
          certifiedAt: new Date(),
        },
      })

      // productId: null dans le where : une photo rattachée entre-temps fait échouer la création
      for (const [position, id] of photoIds.entries()) {
        const { count } = await tx.photo.updateMany({
          where: { id, brandId, productId: null },
          data: { productId: created.id, position },
        })
        if (count !== 1) throw new Error('INVALID_PHOTOS')
      }

      return tx.product.findUniqueOrThrow({
        where: { id: created.id },
        include: { photos: true },
      })
    })

    return toArticle(product, 0)
  },
}
