import bcrypt from 'bcryptjs'
import { DevicePlatform } from '@prisma/client'
import { prisma } from '../../lib/prisma'
import { isValidIban, maskIban, normalizeIban } from '../../lib/iban'

export const FREE_SALES_LIMIT = 10

// Base de l'URL publique de la boutique. Le site n'a pas encore de page marque :
// à ajuster (SHOP_BASE_URL) quand la route existera.
function shopUrl(slug: string) {
  const base = (process.env.SHOP_BASE_URL || 'https://crx-market.fr/marques').replace(/\/+$/, '')
  return `${base}/${slug}`
}

async function findBrandId(userId: string) {
  const brand = await prisma.brand.findUnique({ where: { userId } })
  if (!brand) throw new Error('BRAND_NOT_FOUND')
  return brand.id
}

function toBankAccount(account: { holderName: string; iban: string; bic: string | null }) {
  return { holderName: account.holderName, iban: maskIban(account.iban), bic: account.bic }
}

export const meService = {

  // Profil du créateur : alimente l'accueil et l'écran Profil de l'app (cf. crx-app/docs/apis.md, modèle Me)
  async getMe(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { brand: { include: { bankAccount: { select: { id: true } } } } },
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
        status: brand.status, // PENDING | APPROVED | REJECTED
        submittedAt: brand.createdAt.toISOString(),
        rejectionReason: brand.status === 'REJECTED' ? brand.rejectionReason : null,
      },
      salesCount: sold._sum.quantity ?? 0,
      freeSalesLimit: FREE_SALES_LIMIT,
      shopUrl: shopUrl(brand.slug),
      checklist: {
        shopCreated: Boolean(brand.logo || brand.banner),
        hasArticle: articlesCount > 0,
        hasBankAccount: Boolean(brand.bankAccount),
        shopShared: false, // pas encore suivi
      },
      orderNotificationsEnabled: user.orderNotificationsEnabled,
      unreadNotifications: 0, // pas encore de notifications (GET /notifications)
    }
  },

  // null tant que le créateur n'a pas ajouté son IBAN
  async getBankAccount(userId: string) {
    const brandId = await findBrandId(userId)
    const account = await prisma.bankAccount.findUnique({ where: { brandId } })
    return account ? toBankAccount(account) : null
  },

  // Crée ou remplace le compte
  async saveBankAccount(userId: string, input: { holderName: string; iban: string; bic?: string }) {
    const brandId = await findBrandId(userId)

    const iban = normalizeIban(input.iban)
    if (!isValidIban(iban)) throw new Error('INVALID_IBAN')

    const bic = input.bic ? input.bic.replace(/\s+/g, '').toUpperCase() : null
    if (bic && !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bic)) throw new Error('INVALID_BIC')

    const data = { holderName: input.holderName.trim(), iban, bic }
    const account = await prisma.bankAccount.upsert({
      where: { brandId },
      create: { brandId, ...data },
      update: data,
    })
    return toBankAccount(account)
  },

  async updateSettings(userId: string, data: { orderNotificationsEnabled: boolean }) {
    return prisma.user.update({
      where: { id: userId },
      data: { orderNotificationsEnabled: data.orderNotificationsEnabled },
      select: { orderNotificationsEnabled: true },
    })
  },

  async changePassword(userId: string, currentPassword: string, newPassword: string) {
    const user = await prisma.user.findUnique({ where: { id: userId } })
    if (!user) throw new Error('USER_NOT_FOUND')

    if (!(await bcrypt.compare(currentPassword, user.password))) {
      throw new Error('INVALID_CURRENT_PASSWORD')
    }
    if (currentPassword === newPassword) throw new Error('SAME_PASSWORD')

    await prisma.user.update({
      where: { id: userId },
      data: { password: await bcrypt.hash(newPassword, 12) },
    })
  },

  // Enregistre l'appareil pour les notifications push. Idempotent : l'app l'appelle à chaque
  // démarrage ; un jeton déjà connu (ex. appareil prêté à un autre compte) passe au compte actuel.
  async registerDevice(userId: string, data: { pushToken: string; platform: DevicePlatform }) {
    const device = await prisma.device.upsert({
      where: { pushToken: data.pushToken },
      create: { userId, pushToken: data.pushToken, platform: data.platform },
      update: { userId, platform: data.platform },
    })
    return { id: device.id, platform: device.platform }
  },
}
