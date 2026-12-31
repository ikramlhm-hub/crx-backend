import {
  ArticleCategory,
  Audience,
  MadeBy,
  ParcelSize,
  Prisma,
  PreparationDelay,
} from '@prisma/client'
import { prisma } from '../../lib/prisma'
import { getStorage } from '../../lib/storage'
import { ArticleStatus, SIZES, toArticle } from './articles.mapper'

export const MAX_PRICE_CENTS = 1_000_000 // 10 000 €

export interface CreateArticleInput {
  photoIds: string[]
  name: string
  category: ArticleCategory
  audience: Audience
  description?: string
  materials: { material: string; percent: number }[]
  madeBy: MadeBy
  madeIn: string
  priceCents: number
  stock: Record<string, number>
  preparationDelay: PreparationDelay
  parcelSize: ParcelSize
  hasCertified: boolean
}

// Modification : n'importe quel sous-ensemble des champs de création (sauf la certification)
export type UpdateArticleInput = Partial<Omit<CreateArticleInput, 'hasCertified'>>

// Commandes pas encore terminées : elles bloquent la suppression de l'article
const OPEN_ORDER_STATUSES = ['PENDING', 'CONFIRMED', 'SHIPPED'] as const

async function getBrandId(userId: string) {
  const brand = await prisma.brand.findUnique({ where: { userId }, select: { id: true } })
  if (!brand) throw new Error('BRAND_NOT_FOUND')
  return brand.id
}

async function findOwnArticle(brandId: string, articleId: string) {
  const product = await prisma.product.findFirst({
    where: { id: articleId, brandId },
    include: { photos: true },
  })
  if (!product) throw new Error('ARTICLE_NOT_FOUND')
  return product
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

async function articleWithSales(product: Prisma.ProductGetPayload<{ include: { photos: true } }>) {
  const sales = await salesByProduct([product.id])
  return toArticle(product, sales.get(product.id) ?? 0)
}

// Composition : la somme des pourcentages doit faire 100
function normalizeMaterials(materials: { material: string; percent: number }[]) {
  const total = materials.reduce((sum, m) => sum + m.percent, 0)
  if (total !== 100) throw new Error('MATERIALS_NOT_100')
  return materials.map((m) => ({ material: m.material.trim(), percent: m.percent }))
}

// Tailles dans l'ordre XS → TU, en ignorant celles absentes
function normalizeStock(stock: Record<string, number>) {
  const stockBySize: Record<string, number> = {}
  for (const size of SIZES) {
    if (stock[size] !== undefined) stockBySize[size] = stock[size]
  }
  const stockTotal = Object.values(stockBySize).reduce((sum, n) => sum + n, 0)
  return { stockBySize, stockTotal }
}

// Champs du site web dérivés du stock par taille
function webStockFields(stockBySize: Record<string, number>, stockTotal: number) {
  return {
    stock: stockTotal,
    sizes: Object.keys(stockBySize).filter((size) => stockBySize[size] > 0),
  }
}

// Supprime les fichiers du stockage ; best effort, une photo orpheline ne doit pas faire échouer la requête
async function removeFromStorage(publicIds: string[]) {
  if (publicIds.length === 0) return
  try {
    const storage = getStorage()
    await Promise.allSettled(publicIds.map((publicId) => storage.delete(publicId)))
  } catch {
    // stockage non configuré : rien à supprimer
  }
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

  async getArticle(userId: string, articleId: string) {
    const brandId = await getBrandId(userId)
    return articleWithSales(await findOwnArticle(brandId, articleId))
  },

  async createArticle(userId: string, input: CreateArticleInput) {
    const brandId = await getBrandId(userId)

    if (!input.hasCertified) throw new Error('NOT_CERTIFIED')

    const materials = normalizeMaterials(input.materials)

    if (input.priceCents > MAX_PRICE_CENTS) throw new Error('PRICE_TOO_HIGH')

    const { stockBySize, stockTotal } = normalizeStock(input.stock)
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
          ...webStockFields(stockBySize, stockTotal),
          images: photoIds.map((id) => urlById.get(id)!),
          isActive: true, // l'app publie directement
          // Champs article
          category: input.category,
          audience: input.audience,
          materials,
          madeBy: input.madeBy,
          madeIn: input.madeIn.trim(),
          stockBySize,
          preparationDelay: input.preparationDelay,
          parcelSize: input.parcelSize,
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

  async updateArticle(userId: string, articleId: string, input: UpdateArticleInput) {
    const brandId = await getBrandId(userId)
    const existing = await findOwnArticle(brandId, articleId)

    const data: Prisma.ProductUncheckedUpdateInput = {}

    if (input.name !== undefined) data.name = input.name.trim()
    if (input.description !== undefined) data.description = input.description.trim() || null
    if (input.category !== undefined) data.category = input.category
    if (input.audience !== undefined) data.audience = input.audience
    if (input.madeBy !== undefined) data.madeBy = input.madeBy
    if (input.madeIn !== undefined) data.madeIn = input.madeIn.trim()
    if (input.preparationDelay !== undefined) data.preparationDelay = input.preparationDelay
    if (input.parcelSize !== undefined) data.parcelSize = input.parcelSize

    if (input.materials !== undefined) data.materials = normalizeMaterials(input.materials)

    if (input.priceCents !== undefined) {
      if (input.priceCents > MAX_PRICE_CENTS) throw new Error('PRICE_TOO_HIGH')
      data.price = input.priceCents / 100
    }

    // Le stock envoyé remplace le stock par taille ; 0 est permis (article épuisé)
    if (input.stock !== undefined) {
      const { stockBySize, stockTotal } = normalizeStock(input.stock)
      data.stockBySize = stockBySize
      Object.assign(data, webStockFields(stockBySize, stockTotal))
    }

    // Photos : la liste envoyée remplace celle de l'article (la première = photo principale)
    let keptPhotoIds: string[] | undefined
    let removedPhotos: { id: string; publicId: string }[] = []

    if (input.photoIds !== undefined) {
      keptPhotoIds = input.photoIds
      if (new Set(keptPhotoIds).size !== keptPhotoIds.length) throw new Error('INVALID_PHOTOS')

      // Photos libres de la marque, ou déjà sur cet article
      const candidates = await prisma.photo.findMany({
        where: {
          id: { in: keptPhotoIds },
          brandId,
          OR: [{ productId: null }, { productId: articleId }],
        },
      })
      if (candidates.length !== keptPhotoIds.length) throw new Error('INVALID_PHOTOS')

      const urlById = new Map(candidates.map((p) => [p.id, p.url]))
      data.images = keptPhotoIds.map((id) => urlById.get(id)!)
      removedPhotos = existing.photos
        .filter((p) => !keptPhotoIds!.includes(p.id))
        .map((p) => ({ id: p.id, publicId: p.publicId }))
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (Object.keys(data).length > 0) {
        await tx.product.update({ where: { id: articleId }, data })
      }

      if (keptPhotoIds) {
        for (const [position, id] of keptPhotoIds.entries()) {
          const { count } = await tx.photo.updateMany({
            where: { id, brandId, OR: [{ productId: null }, { productId: articleId }] },
            data: { productId: articleId, position },
          })
          if (count !== 1) throw new Error('INVALID_PHOTOS')
        }
        await tx.photo.deleteMany({ where: { id: { in: removedPhotos.map((p) => p.id) } } })
      }

      return tx.product.findUniqueOrThrow({
        where: { id: articleId },
        include: { photos: true },
      })
    })

    await removeFromStorage(removedPhotos.map((p) => p.publicId))

    return articleWithSales(updated)
  },

  async setStatus(userId: string, articleId: string, status: ArticleStatus) {
    const brandId = await getBrandId(userId)
    await findOwnArticle(brandId, articleId)

    const updated = await prisma.product.update({
      where: { id: articleId },
      data: { isActive: status === 'live' },
      include: { photos: true },
    })

    return articleWithSales(updated)
  },

  async deleteArticle(userId: string, articleId: string) {
    const brandId = await getBrandId(userId)
    const article = await findOwnArticle(brandId, articleId)

    const openOrders = await prisma.orderItem.count({
      where: { productId: articleId, order: { status: { in: [...OPEN_ORDER_STATUSES] } } },
    })
    if (openOrders > 0) throw new Error('ARTICLE_HAS_OPEN_ORDERS')

    try {
      await prisma.$transaction([
        prisma.photo.deleteMany({ where: { productId: articleId } }),
        prisma.product.delete({ where: { id: articleId } }),
      ])
    } catch (err: any) {
      // OrderItem pointe vers Product : un article déjà commandé (même livré) ne peut pas être supprimé
      if (err?.code === 'P2003') throw new Error('ARTICLE_HAS_ORDERS')
      throw err
    }

    await removeFromStorage(article.photos.map((p) => p.publicId))
  },
}
