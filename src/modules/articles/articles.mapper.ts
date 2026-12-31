import { Photo, Prisma, Product } from '@prisma/client'

export const SIZES = ['XS', 'S', 'M', 'L', 'XL', 'TU'] as const

export type ArticleStatus = 'live' | 'offline'

type ProductWithPhotos = Product & { photos: Photo[] }

// Postgres (jsonb) ne garde pas l'ordre des clés : on renvoie les tailles de XS à TU
function stockBySize(product: Product): Record<string, number> {
  const stored = (product.stockBySize ?? {}) as Record<string, number>
  const ordered: Record<string, number> = {}
  for (const size of SIZES) {
    if (stored[size] !== undefined) ordered[size] = stored[size]
  }
  return ordered
}

// Forme renvoyée à l'app créateur (cf. crx-app/docs/apis.md, modèle Article)
export function toArticle(product: ProductWithPhotos, salesCount: number) {
  const photos = [...product.photos]
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .map((p) => ({ id: p.id, url: p.url }))

  return {
    id: product.id,
    name: product.name,
    status: (product.isActive ? 'live' : 'offline') as ArticleStatus,
    priceCents: Math.round(product.price * 100),
    stockTotal: product.stock,
    salesCount,
    isUnique: product.stock === 1,
    mainPhotoUrl: photos[0]?.url ?? product.images[0] ?? null,
    statusMessage: product.statusMessage,
    photos,
    category: product.category,
    audience: product.audience,
    description: product.description,
    materials: (product.materials as Prisma.JsonArray | null) ?? [],
    madeBy: product.madeBy,
    madeIn: product.madeIn,
    stock: stockBySize(product),
    preparationDelay: product.preparationDelay,
    parcelSize: product.parcelSize,
    createdAt: product.createdAt.toISOString(),
    updatedAt: product.updatedAt.toISOString(),
  }
}
