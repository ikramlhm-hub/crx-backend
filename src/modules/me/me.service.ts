import { prisma } from '../../lib/prisma'

export const FREE_SALES_LIMIT = 10

// Base de l'URL publique de la boutique. Le site n'a pas encore de page marque :
// à ajuster (SHOP_BASE_URL) quand la route existera.
function shopUrl(slug: string) {
  const base = (process.env.SHOP_BASE_URL || 'https://crx-market.fr/marques').replace(/\/+$/, '')
  return `${base}/${slug}`
}

export const meService = {

  // Profil du créateur : alimente l'accueil et l'écran Profil de l'app (cf. crx-app/docs/apis.md, modèle Me)
  async getMe(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { brand: true },
    })

    if (!user || !user.brand) {
      throw new Error('BRAND_NOT_FOUND')
    }

    const brand = user.brand

    const [articlesCount, sold] = await Promise.all([
      prisma.product.count({ where: { brandId: brand.id } }),
      // Unités vendues, hors commandes annulées (même règle que salesCount des articles)
      prisma.orderItem.aggregate({
        where: { product: { brandId: brand.id }, order: { status: { not: 'CANCELLED' } } },
        _sum: { quantity: true },
      }),
    ])

    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      brandName: brand.name,
      application: {
        status: brand.status.toLowerCase(), // pending | approved | rejected
        submittedAt: brand.createdAt.toISOString(),
        rejectionReason: brand.status === 'REJECTED' ? brand.rejectionReason : null,
      },
      salesCount: sold._sum.quantity ?? 0,
      freeSalesLimit: FREE_SALES_LIMIT,
      shopUrl: shopUrl(brand.slug),
      checklist: {
        shopCreated: Boolean(brand.logo || brand.banner),
        hasArticle: articlesCount > 0,
        hasBankAccount: false, // pas encore géré (GET/PUT /me/bank-account)
        shopShared: false, // pas encore suivi
      },
      orderNotificationsEnabled: user.orderNotificationsEnabled,
      unreadNotifications: 0, // pas encore de notifications (GET /notifications)
    }
  },
}
