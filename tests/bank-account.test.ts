import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { buildApp } from '../src/app'
import { prisma } from '../src/lib/prisma'

const app = buildApp()

// IBAN d'exemple publics (aucun compte réel)
const IBAN_FR = 'FR1420041010050500013M02606'
const IBAN_BE = 'BE68539007547034'

describe('Bank account', () => {
  const emails: string[] = []
  let token: string

  async function newUser(role: 'BRAND' | 'CONSUMER') {
    const email = `bank-${role.toLowerCase()}-${Date.now()}@crx.fr`
    emails.push(email)
    await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email, password: 'password123', role } })
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'password123' } })
    return res.json().data.accessToken as string
  }

  function call(method: 'GET' | 'PUT', payload?: object, auth: string | null = token, url = '/api/me/bank-account') {
    return app.inject({ method, url, payload, headers: auth ? { authorization: `Bearer ${auth}` } : {} })
  }

  beforeAll(async () => {
    await app.ready()
    token = await newUser('BRAND')
  })

  afterAll(async () => {
    const users = await prisma.user.findMany({ where: { email: { in: emails } } })
    const userIds = users.map((u) => u.id)
    await prisma.refreshToken.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.brand.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    await app.close()
    await prisma.$disconnect()
  })

  it('returns null before any account is saved', async () => {
    const res = await call('GET')
    expect(res.statusCode).toBe(200)
    expect(res.json().data).toBeNull()
  })

  it('saves an account and only ever returns a masked IBAN', async () => {
    const expected = { holderName: 'Jeanne Martin', iban: 'FR14 •••• •••• 2606', bic: 'PSSTFRPPXXX' }
    const saved = await call('PUT', {
      holderName: '  Jeanne Martin ',
      iban: 'fr14 2004 1010 0505 0001 3m02 606',
      bic: 'psstfrppxxx',
    })

    expect(saved.statusCode).toBe(200)
    expect(saved.json().data).toEqual(expected)
    const read = await call('GET')
    expect(read.json().data).toEqual(expected)
    expect(saved.body + read.body).not.toContain(IBAN_FR)
  })

  it('ticks hasBankAccount in GET /me', async () => {
    const res = await call('GET', undefined, token, '/api/me')
    expect(res.json().data.checklist.hasBankAccount).toBe(true)
  })

  it('replaces the existing account', async () => {
    const res = await call('PUT', { holderName: 'Atelier Jeanne', iban: IBAN_BE })
    expect(res.json().data).toEqual({ holderName: 'Atelier Jeanne', iban: 'BE68 •••• •••• 7034', bic: null })
  })

  it.each([
    ['a wrong check digit', { holderName: 'J', iban: 'BE68539007547035' }, 'IBAN invalide'],
    ['a malformed IBAN', { holderName: 'J', iban: 'not-an-iban' }, 'IBAN invalide'],
    ['a malformed BIC', { holderName: 'J', iban: IBAN_BE, bic: '123' }, 'BIC invalide'],
  ])('rejects %s', async (_label, payload, message) => {
    const res = await call('PUT', payload)
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ success: false, message })
  })

  it('rejects a blank holder name', async () => {
    expect((await call('PUT', { holderName: '   ', iban: IBAN_BE })).statusCode).toBe(400)
  })

  it('requires a brand account', async () => {
    expect((await call('GET', undefined, null)).statusCode).toBe(401)
    expect((await call('GET', undefined, await newUser('CONSUMER'))).statusCode).toBe(403)
  })
})
