import { DeliveryMode, OrderStatus, Photo, Prisma } from '@prisma/client'

export type CreatorOrderStatus = 'toShip' | 'inProduction' | 'shipped' | 'delivered'

// Statuts visibles dans l'app créateur. PENDING (non payée) et CANCELLED n'y apparaissent pas.
// `inProduction` (précommandes) n'a pas encore de statut en base : la liste reste vide.
export const STATUS_TO_DB: Record<CreatorOrderStatus, OrderStatus[]> = {
  toShip: ['CONFIRMED'],
  inProduction: [],
  shipped: ['SHIPPED'],
  delivered: ['DELIVERED'],
}

export const VISIBLE_DB_STATUSES: OrderStatus[] = ['CONFIRMED', 'SHIPPED', 'DELIVERED']

const DB_TO_STATUS: Partial<Record<OrderStatus, CreatorOrderStatus>> = {
  CONFIRMED: 'toShip',
  SHIPPED: 'shipped',
  DELIVERED: 'delivered',
}

const DELIVERY_TO_APP: Record<DeliveryMode, 'relayPoint' | 'home'> = {
  RELAY_POINT: 'relayPoint',
  HOME: 'home',
}

// Délai de préparation de l'article -> nombre de jours pour expédier (borne haute)
const DELAY_DAYS: Record<string, number> = {
  ONE_TO_THREE_DAYS: 3,
  THREE_TO_SEVEN_DAYS: 7,
  ONE_TO_TWO_WEEKS: 14,
}
const DEFAULT_DELAY_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000

// Inclut uniquement les lignes de la marque : une commande peut contenir plusieurs marques.
export function orderInclude(brandId: string) {
  return {
    user: { select: { firstName: true, lastName: true, phone: true } },
    items: {
      where: { product: { brandId } },
      orderBy: { id: 'asc' },
      include: {
        product: {
          select: {
            id: true,
            name: true,
            images: true,
            preparationDelay: true,
            parcelSize: true,
            photos: true,
          },
        },
      },
    },
  } satisfies Prisma.OrderInclude
}

export type OrderWithBrandItems = Prisma.OrderGetPayload<{ include: ReturnType<typeof orderInclude> }>

function mainPhotoUrl(photos: Photo[], images: string[]): string | null {
  const [first] = [...photos].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
  return first?.url ?? images[0] ?? null
}

function shipDeadline(order: OrderWithBrandItems): Date {
  const days = order.items.length
    ? Math.max(...order.items.map((i) => DELAY_DAYS[i.product.preparationDelay ?? ''] ?? DEFAULT_DELAY_DAYS))
    : DEFAULT_DELAY_DAYS
  return new Date(order.createdAt.getTime() + days * DAY_MS)
}

// Montant de la marque sur cette commande, en centimes
function amountCents(order: OrderWithBrandItems): number {
  return order.items.reduce((sum, i) => sum + Math.round(i.price * 100) * i.quantity, 0)
}

// Forme renvoyée à l'app créateur (cf. crx-app/docs/apis.md, modèle Order).
// L'app affiche une commande = un article : on expose la première ligne de la marque.
export function toOrderListItem(order: OrderWithBrandItems, now = new Date()) {
  const status = DB_TO_STATUS[order.status]!
  const item = order.items[0]
  const deadline = shipDeadline(order)

  return {
    id: order.id,
    number: order.number,
    status,
    article: item
      ? {
          id: item.product.id,
          name: item.product.name,
          photoUrl: mainPhotoUrl(item.product.photos, item.product.images),
        }
      : null,
    size: item?.size ?? null,
    quantity: order.items.reduce((sum, i) => sum + i.quantity, 0),
    buyer: {
      firstName: order.user.firstName,
      lastInitial: order.user.lastName?.charAt(0).toUpperCase() || null,
    },
    delivery: order.delivery ? DELIVERY_TO_APP[order.delivery] : null,
    amountCents: amountCents(order),
    shipBefore: deadline.toISOString().slice(0, 10),
    isUrgent: status === 'toShip' && deadline.getTime() - now.getTime() <= DAY_MS,
    shippedAt: order.shippedAt?.toISOString() ?? null,
    deliveredAt: order.deliveredAt?.toISOString() ?? null,
    preorder: null,
  }
}

export function toOrderDetail(order: OrderWithBrandItems, now = new Date()) {
  const base = toOrderListItem(order, now)

  const history = [{ status: 'paid', at: order.createdAt.toISOString() }]
  if (order.shippedAt) history.push({ status: 'shipped', at: order.shippedAt.toISOString() })
  if (order.deliveredAt) history.push({ status: 'delivered', at: order.deliveredAt.toISOString() })

  return {
    ...base,
    buyer: {
      firstName: order.user.firstName,
      lastName: order.user.lastName,
      lastInitial: base.buyer.lastInitial,
      phone: order.user.phone,
    },
    address: order.address,
    items: order.items.map((i) => ({
      articleId: i.product.id,
      name: i.product.name,
      photoUrl: mainPhotoUrl(i.product.photos, i.product.images),
      size: i.size,
      quantity: i.quantity,
      priceCents: Math.round(i.price * 100),
      parcelSize: i.product.parcelSize,
    })),
    tracking: {
      carrier: order.carrier,
      trackingNumber: order.trackingNumber,
    },
    history,
    createdAt: order.createdAt.toISOString(),
  }
}
