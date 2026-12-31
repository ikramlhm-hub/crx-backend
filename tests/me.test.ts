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

function getMe(token?: string) {
  return app.inject({
    method: 'GET',
    url: '/api/me',
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
}

describe('Me module', () => {
  const createdEmails: string[] = []

  async function registerUser(role: 'BRAND' | 'CONSUMER', label: string) {
    const email = `${label}-${Date.now()}@crx.fr`
    createdEmails.push(email)
    await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email, password: 'password123', role },
    })
    return email
  }

  beforeAll(async () => {
    await app.ready()
  })

  afterAll(async () => {
    const users = await prisma.user.findMany({ where: { email: { in: createdEmails } } })
    const userIds = users.map((u) => u.id)
    await prisma.refreshToken.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.brand.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    await app.close()
    await prisma.$disconnect()
  })

  it('returns the creator profile for the seed brand', async () => {
    const token = await login('createur@crx.fr', 'password123')
    const res = await getMe(token)

    expect(res.statusCode).toBe(200)
    const me = res.json().data
    expect(res.json().success).toBe(true)
    expect(me.email).toBe('createur@crx.fr')
    expect(typeof me.brandName).toBe('string')
    expect(['PENDING', 'APPROVED', 'REJECTED']).toContain(me.application.status)
    expect(typeof me.application.submittedAt).toBe('string')
    expect(me.freeSalesLimit).toBe(10)
    expect(me.salesCount).toBeGreaterThanOrEqual(0)
    expect(me.shopUrl).toMatch(/^https?:\/\/.+\/.+/)
    expect(me.checklist.hasArticle).toBe(true) // le seed a des produits
    expect(me.checklist.hasBankAccount).toBe(false)
    expect(me.orderNotificationsEnabled).toBe(true)
    expect(me.unreadNotifications).toBe(0)
  })

  it('shows a new brand as pending with an empty checklist', async () => {
    const email = await registerUser('BRAND', 'me-new-brand')
    const res = await getMe(await login(email, 'password123'))

    expect(res.statusCode).toBe(200)
    const me = res.json().data
    expect(me.application.status).toBe('PENDING')
    expect(me.application.rejectionReason).toBeNull()
    expect(me.salesCount).toBe(0)
    expect(me.checklist).toEqual({
      shopCreated: false,
      hasArticle: false,
      hasBankAccount: false,
      shopShared: false,
    })
  })

  it('returns the rejection reason when the application is rejected', async () => {
    const email = await registerUser('BRAND', 'me-rejected')
    const user = await prisma.user.findUniqueOrThrow({ where: { email } })
    await prisma.brand.update({
      where: { userId: user.id },
      data: { status: 'REJECTED', rejectionReason: 'SIRET introuvable' },
    })

    const me = (await getMe(await login(email, 'password123'))).json().data
    expect(me.application.status).toBe('REJECTED')
    expect(me.application.rejectionReason).toBe('SIRET introuvable')
  })

  it('requires authentication', async () => {
    expect((await getMe()).statusCode).toBe(401)
  })

  it('refuses consumers', async () => {
    const email = await registerUser('CONSUMER', 'me-consumer')
    const res = await getMe(await login(email, 'password123'))
    expect(res.statusCode).toBe(403)
  })
})
