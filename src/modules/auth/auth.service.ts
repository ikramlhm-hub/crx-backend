import { randomUUID } from 'crypto'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { Prisma } from '@prisma/client'
import { prisma } from '../../lib/prisma'
import { RegisterInput, LoginInput, ApplyInput } from './auth.schemas'

const JWT_SECRET = process.env.JWT_SECRET!
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '15m'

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
}