import { createHash, randomBytes, randomUUID } from 'crypto'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { Prisma } from '@prisma/client'
import { prisma } from '../../lib/prisma'
import { buildPasswordResetLink, sendPasswordResetEmail } from '../../emails/passwordReset'
import { RegisterInput, LoginInput, ApplyInput } from './auth.schemas'

const JWT_SECRET = process.env.JWT_SECRET!
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '15m'

const RESET_TOKEN_TTL_MS = 60 * 60 * 1000 // le lien est valable 1 heure
const RESET_REQUEST_COOLDOWN_MS = 60 * 1000 // au plus un email par minute et par compte

// Seul le hash du jeton est stocké : une fuite de la base ne donne pas de liens utilisables
function hashResetToken(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

type TokenUser = { id: string; email: string; role: 'CONSUMER' | 'BRAND' | 'ADMIN' }

// Access token + refresh token (enregistré en base), partagé par login et apply
async function issueTokens(user: TokenUser) {
  const accessToken = jwt.sign(
    { userId: user.id, role: user.role },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN as any }
  )

  // jwtid aléatoire : sans lui, deux connexions dans la même seconde
  // produisent le même token et violent la contrainte @unique
  const refreshToken = jwt.sign(
    { userId: user.id },
    JWT_SECRET,
    { expiresIn: '7d' as any, jwtid: randomUUID() }
  )

  const expiresAt = new Date()
  expiresAt.setDate(expiresAt.getDate() + 7)

  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      token: refreshToken,
      expiresAt,
    },
  })

  return {
    accessToken,
    refreshToken,
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
    },
  }
}

function slugifyBrandName(name: string) {
  return (
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'marque'
  )
}

// Premier slug libre : atelier-jeanne, atelier-jeanne-2, atelier-jeanne-3…
async function uniqueBrandSlug(tx: Prisma.TransactionClient, brandName: string) {
  const base = slugifyBrandName(brandName)
  const taken = new Set(
    (await tx.brand.findMany({ where: { slug: { startsWith: base } }, select: { slug: true } }))
      .map((b) => b.slug)
  )

  if (!taken.has(base)) return base
  for (let n = 2; ; n++) {
    if (!taken.has(`${base}-${n}`)) return `${base}-${n}`
  }
}

function generateSlug(email: string) {
  const base = email
    .split('@')[0]
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

  return `${base}-${Date.now()}`
}

export const authService = {
  async register(data: RegisterInput) {
    const existing = await prisma.user.findUnique({
      where: { email: data.email },
    })

    if (existing) {
      throw new Error('EMAIL_ALREADY_EXISTS')
    }

    const hashedPassword = await bcrypt.hash(data.password, 12)

    const user = await prisma.$transaction(async (tx) => {
      const createdUser = await tx.user.create({
        data: {
          email: data.email,
          password: hashedPassword,
          role: data.role,
        },
        select: {
          id: true,
          email: true,
          role: true,
          createdAt: true,
        },
      })

      if (data.role === 'BRAND') {
        const brandName = data.email.split('@')[0]

        await tx.brand.create({
          data: {
            userId: createdUser.id,
            name: brandName,
            slug: generateSlug(data.email),
            description: 'Nouvelle marque inscrite sur CRX.',
            story: '',
            banner: '',
            logo: '',
            credits: 0,
            isActive: false,
            status: 'PENDING',
          },
        })
      }

      return createdUser
    })

    return user
  },

  async login(data: LoginInput) {
    const user = await prisma.user.findUnique({
      where: { email: data.email },
    })

    if (!user) {
      throw new Error('INVALID_CREDENTIALS')
    }

    const isValid = await bcrypt.compare(data.password, user.password)

    if (!isValid) {
      throw new Error('INVALID_CREDENTIALS')
    }

    return issueTokens(user)
  },

  // Candidature complète d'un créateur (inscription en 4 étapes de l'app) :
  // crée le compte + la marque en attente de validation, et connecte directement.
  async apply(data: ApplyInput) {
    const normalizedPhone = data.phone.replace(/\s+/g, '')

    const [existingEmail, existingSiret] = await Promise.all([
      prisma.user.findUnique({ where: { email: data.email } }),
      prisma.brand.findUnique({ where: { siret: data.siret } }),
    ])
    if (existingEmail) throw new Error('EMAIL_ALREADY_EXISTS')
    if (existingSiret) throw new Error('SIRET_ALREADY_USED')

    const birthDate = new Date(`${data.birthDate}T00:00:00.000Z`)
    if (Number.isNaN(birthDate.getTime()) || birthDate.toISOString().slice(0, 10) !== data.birthDate) {
      throw new Error('INVALID_BIRTH_DATE') // ex. 2000-02-31
    }
    if (birthDate > new Date()) throw new Error('INVALID_BIRTH_DATE')

    const hashedPassword = await bcrypt.hash(data.password, 12)

    let user: TokenUser
    try {
      user = await prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            email: data.email,
            password: hashedPassword,
            role: 'BRAND',
            firstName: data.firstName.trim(),
            lastName: data.lastName.trim(),
            birthDate,
            phone: normalizedPhone,
            address: data.address.trim(),
            postalCode: data.postalCode.trim(),
            country: data.country,
          },
          select: { id: true, email: true, role: true },
        })

        await tx.brand.create({
          data: {
            userId: created.id,
            name: data.brandName.trim(),
            slug: await uniqueBrandSlug(tx, data.brandName),
            siret: data.siret,
            designedBy: data.designedBy,
            madeBy: data.madeBy,
            attestedAt: new Date(),
            credits: 0,
            isActive: false,
            status: 'PENDING',
          },
        })

        return created
      })
    } catch (err: any) {
      // Course entre deux candidatures simultanées : les contraintes d'unicité tranchent
      if (err?.code === 'P2002') {
        const target = String(err.meta?.target ?? '')
        if (target.includes('email')) throw new Error('EMAIL_ALREADY_EXISTS')
        if (target.includes('siret')) throw new Error('SIRET_ALREADY_USED')
      }
      throw err
    }

    return issueTokens(user)
  },

  async logout(refreshToken: string) {
    await prisma.refreshToken.deleteMany({
      where: { token: refreshToken },
    })
  },

  async refresh(refreshToken: string) {
    const existing = await prisma.refreshToken.findUnique({
      where: { token: refreshToken },
      include: { user: true },
    })

    if (!existing || existing.expiresAt < new Date()) {
      throw new Error('INVALID_REFRESH_TOKEN')
    }

    const accessToken = jwt.sign(
      { userId: existing.user.id, role: existing.user.role },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN as any }
    )

    return { accessToken }
  },

  // « Mot de passe oublié » : envoie un lien de réinitialisation. Ne révèle jamais
  // si l'email existe (le contrôleur répond toujours pareil).
  async forgotPassword(email: string) {
    const user = await prisma.user.findUnique({ where: { email } })
    if (!user) return

    // Limite le nombre d'emails envoyés à une même personne
    const recent = await prisma.passwordResetToken.findFirst({
      where: { userId: user.id, createdAt: { gt: new Date(Date.now() - RESET_REQUEST_COOLDOWN_MS) } },
    })
    if (recent) return

    const token = randomBytes(32).toString('hex')

    await prisma.$transaction([
      // un seul lien valable à la fois
      prisma.passwordResetToken.deleteMany({ where: { userId: user.id, usedAt: null } }),
      prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: hashResetToken(token),
          expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS),
        },
      }),
    ])

    try {
      await sendPasswordResetEmail(user.email, buildPasswordResetLink(token))
    } catch (err) {
      // Un échec d'envoi ne doit pas changer la réponse (sinon on révélerait que le compte existe)
      console.error('Envoi de l\'email de réinitialisation impossible :', err)
    }
  },

  // Choisit un nouveau mot de passe avec le jeton reçu par email
  async resetPassword(token: string, newPassword: string) {
    const record = await prisma.passwordResetToken.findUnique({
      where: { tokenHash: hashResetToken(token) },
    })

    if (!record || record.usedAt || record.expiresAt < new Date()) {
      throw new Error('INVALID_RESET_TOKEN')
    }

    const hashedPassword = await bcrypt.hash(newPassword, 12)

    await prisma.$transaction(async (tx) => {
      // updateMany avec usedAt: null : deux requêtes simultanées ne peuvent pas utiliser le même lien
      const { count } = await tx.passwordResetToken.updateMany({
        where: { id: record.id, usedAt: null },
        data: { usedAt: new Date() },
      })
      if (count !== 1) throw new Error('INVALID_RESET_TOKEN')

      await tx.user.update({ where: { id: record.userId }, data: { password: hashedPassword } })

      // le compte a pu être compromis : toutes les sessions ouvertes sont fermées
      await tx.refreshToken.deleteMany({ where: { userId: record.userId } })
    })
  },
}