import { Prisma } from '@prisma/client'
import { prisma } from '../../lib/prisma'
import {
  CreatorOrderStatus,
  STATUS_TO_DB,
  VISIBLE_DB_STATUSES,
  orderInclude,
  toOrderDetail,
  toOrderListItem,
} from './orders.mapper'

const DEFAULT_LIMIT = 20
const MAX_LIMIT = 50

async function findBrandId(userId: string) {
  const brand = await prisma.brand.findUnique({ where: { userId } })
  if (!brand) throw new Error('BRAND_NOT_FOUND')
  return brand.id
}

// Commandes contenant au moins un article de la marque
function brandOrdersWhere(brandId: string): Prisma.OrderWhereInput {
  return { items: { some: { product: { brandId } } } }
}

export const ordersService = {

  async createOrder(userId: string, data: {
    items: { productId: string; quantity: number }[]
    address: {
      street: string
      city: string
      zipCode: string
      country: string
    }
  }) {
    // Vérifier que tous les produits existent et ont assez de stock
    const productIds = data.items.map(i => i.productId)

    const products = await prisma.product.findMany({
      where: { id: { in: productIds }, isActive: true }
    })

    if (products.length !== data.items.length) {
      throw new Error('PRODUCT_NOT_FOUND')
    }

    for (const item of data.items) {
      const product = products.find(p => p.id === item.productId)!
      if (product.stock < item.quantity) {
        throw new Error('INSUFFICIENT_STOCK')
      }
    }

    // Calculer le total
    const total = data.items.reduce((sum, item) => {
      const product = products.find(p => p.id === item.productId)!
      return sum + product.price * item.quantity
    }, 0)

    // Créer la commande + items + mettre à jour le stock
    const order = await prisma.$transaction(async (tx) => {
      const newOrder = await tx.order.create({
        data: {
          userId,
          total,
          address: data.address,
          items: {
            create: data.items.map(item => {
              const product = products.find(p => p.id === item.productId)!
              return {
                productId: item.productId,
                quantity: item.quantity,
                price: product.price
              }
            })
          }
        },
        include: { items: true }
      })

      // Décrémenter le stock de chaque produit
      for (const item of data.items) {
        await tx.product.update({
          where: { id: item.productId },
          data: { stock: { decrement: item.quantity } }
        })
      }

      return newOrder
    })

    return order
  },

  async getMyOrders(userId: string) {
    return prisma.order.findMany({
      where: { userId },
      include: {
        items: {
          include: {
            product: {
              select: {
                name: true,
                images: true,
                brand: {
                  select: { name: true, slug: true }
                }
              }
            }
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    })
  },

  async getOrderById(userId: string, orderId: string) {
    const order = await prisma.order.findFirst({
      where: { id: orderId, userId },
      include: {
        items: {
          include: {
            product: {
              select: {
                name: true,
                images: true,
                brand: {
                  select: { name: true, slug: true }
                }
              }
            }
          }
        }
      }
    })

    if (!order) {
      throw new Error('ORDER_NOT_FOUND')
    }

    return order
  },

  async getBrandOrders(userId: string) {
    const brand = await prisma.brand.findUnique({
      where: { userId }
    })

    if (!brand) {
      throw new Error('BRAND_NOT_FOUND')
    }

    return prisma.order.findMany({
      where: {
        items: {
          some: {
            product: { brandId: brand.id }
          }
        }
      },
      include: {
        items: {
          where: {
            product: { brandId: brand.id }
          },
          include: {
            product: {
              select: { name: true, images: true }
            }
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    })
  },

  async updateOrderStatus(orderId: string, status: 'CONFIRMED' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED') {
    const order = await prisma.order.findUnique({
      where: { id: orderId }
    })

    if (!order) {
      throw new Error('ORDER_NOT_FOUND')
    }

    // Renseigne les dates d'expédition / livraison affichées dans l'app créateur,
    // sans écraser celles déjà posées (ex. expédition faite par le créateur).
    const now = new Date()
    const data: Prisma.OrderUpdateInput = { status }

    // Une commande livrée a forcément été expédiée
    if (status === 'SHIPPED' || status === 'DELIVERED') {
      data.shippedAt = order.shippedAt ?? now
    }
    if (status === 'DELIVERED') {
      data.deliveredAt = order.deliveredAt ?? now
    }

    return prisma.order.update({ where: { id: orderId }, data })
  },

  // ── App créateur : GET /me/orders ──────────────────────────────────────────
  async listCreatorOrders(userId: string, query: {
    status?: CreatorOrderStatus
    limit?: number
    cursor?: string
  }) {
    const brandId = await findBrandId(userId)
    const limit = Math.min(Math.max(query.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT)
    const base = brandOrdersWhere(brandId)

    // Compteurs par onglet : ils ne dépendent pas de la pagination ni du filtre
    const grouped = await prisma.order.groupBy({
      by: ['status'],
      where: { ...base, status: { in: VISIBLE_DB_STATUSES } },
      _count: { _all: true },
    })
    const countOf = (statuses: string[]) =>
      grouped.filter((g) => statuses.includes(g.status)).reduce((sum, g) => sum + g._count._all, 0)
    const counts = {
      toShip: countOf(STATUS_TO_DB.toShip),
      inProduction: countOf(STATUS_TO_DB.inProduction),
      shipped: countOf(STATUS_TO_DB.shipped),
      delivered: countOf(STATUS_TO_DB.delivered),
    }

    const statuses = query.status ? STATUS_TO_DB[query.status] : VISIBLE_DB_STATUSES
    if (statuses.length === 0) {
      return { orders: [], nextCursor: null, counts }
    }

    // « À expédier » : les plus anciennes d'abord (les plus urgentes). Le reste : les plus récentes.
    const direction = query.status === 'toShip' ? 'asc' : 'desc'
    const rows = await prisma.order.findMany({
      where: { ...base, status: { in: statuses } },
      include: orderInclude(brandId),
      orderBy: [{ createdAt: direction }, { id: direction }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    })

    const hasMore = rows.length > limit
    const page = hasMore ? rows.slice(0, limit) : rows
    return {
      orders: page.map((o) => toOrderListItem(o)),
      nextCursor: hasMore ? page[page.length - 1].id : null,
      counts,
    }
  },

  // ── App créateur : GET /me/orders/:id ──────────────────────────────────────
  async getCreatorOrder(userId: string, orderId: string) {
    const brandId = await findBrandId(userId)
    const order = await prisma.order.findFirst({
      where: { id: orderId, ...brandOrdersWhere(brandId), status: { in: VISIBLE_DB_STATUSES } },
      include: orderInclude(brandId),
    })
    if (!order) throw new Error('ORDER_NOT_FOUND')
    return toOrderDetail(order)
  },

  // ── App créateur : POST /me/orders/:id/ship ────────────────────────────────
  async shipCreatorOrder(userId: string, orderId: string, input: {
    carrier: string
    trackingNumber: string
  }) {
    const brandId = await findBrandId(userId)
    const order = await prisma.order.findFirst({
      where: { id: orderId, ...brandOrdersWhere(brandId), status: { in: VISIBLE_DB_STATUSES } },
    })
    if (!order) throw new Error('ORDER_NOT_FOUND')
    if (order.status !== 'CONFIRMED') throw new Error('ORDER_NOT_SHIPPABLE')

    // Le filtre sur le statut évite une double expédition si deux requêtes arrivent ensemble
    const { count } = await prisma.order.updateMany({
      where: { id: orderId, status: 'CONFIRMED' },
      data: {
        status: 'SHIPPED',
        shippedAt: new Date(),
        carrier: input.carrier.trim(),
        trackingNumber: input.trackingNumber.trim(),
      },
    })
    if (count === 0) throw new Error('ORDER_NOT_SHIPPABLE')

    return this.getCreatorOrder(userId, orderId)
  }
}
