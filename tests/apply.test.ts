import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { buildApp } from '../src/app'
import { prisma } from '../src/lib/prisma'

const app = buildApp()

let counter = 0
const runId = Date.now()

// SIRET de 14 chiffres, unique à chaque appel
function nextSiret() {
  return String(runId + counter++).padStart(14, '0')
}

describe('Auth — creator application (POST /auth/apply)', () => {
  const createdEmails: string[] = []

  function body(overrides: Record<string, unknown> = {}) {
    const email = `apply-${runId}-${counter}@crx.fr`
    createdEmails.push(email)
    return {
      email,
      password: 'password1',
      firstName: 'Jeanne',
      lastName: 'Martin',
      birthDate: '1994-03-12',
      phone: '+33 6 12 34 56 78',
      address: '12 rue des Ateliers',
      postalCode: '75011',
      country: 'FR',
      brandName: `Atelier Jeanne ${runId}`,
      siret: nextSiret(),
      designedBy: 'ME',
      madeBy: 'WORKSHOP_IN_FRANCE',
      hasAttested: true,
      ...overrides,
    }
  }

  function apply(payload: object) {
    return app.inject({ method: 'POST', url: '/api/auth/apply', payload })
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

  it('creates the account and a pending brand, and signs the creator in', async () => {
    const payload = body()
    const res = await apply(payload)

    expect(res.statusCode).toBe(201)
    const data = res.json().data
    expect(res.json().success).toBe(true)
    expect(data.user).toMatchObject({ email: payload.email, role: 'BRAND' })
    expect(typeof data.accessToken).toBe('string')
    expect(typeof data.refreshToken).toBe('string')
    expect(data.user.password).toBeUndefined()

    const user = await prisma.user.findUniqueOrThrow({
      where: { email: payload.email },
      include: { brand: true },
    })
    expect(user.firstName).toBe('Jeanne')
    expect(user.lastName).toBe('Martin')
    expect(user.birthDate!.toISOString().slice(0, 10)).toBe('1994-03-12')
    expect(user.phone).toBe('+33612345678') // espaces retirés
    expect(user.address).toBe('12 rue des Ateliers')
    expect(user.postalCode).toBe('75011')
    expect(user.country).toBe('FR')
    expect(user.password).not.toBe('password1')

    expect(user.brand).toMatchObject({
      name: payload.brandName,
      siret: payload.siret,
      designedBy: 'ME',
      madeBy: 'WORKSHOP_IN_FRANCE',
      status: 'PENDING',
      isActive: false,
      credits: 0,
    })
    expect(user.brand!.attestedAt).not.toBeNull()
  })

  it('returns tokens that work right away (GET /me and /auth/refresh)', async () => {
    const payload = body()
    const data = (await apply(payload)).json().data

    const me = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { authorization: `Bearer ${data.accessToken}` },
    })
    expect(me.statusCode).toBe(200)
    expect(me.json().data).toMatchObject({
      firstName: 'Jeanne',
      brandName: payload.brandName,
      application: { status: 'PENDING' },
    })

    const refreshed = await app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      payload: { refreshToken: data.refreshToken },
    })
    expect(refreshed.statusCode).toBe(200)
    expect(typeof refreshed.json().data.accessToken).toBe('string')
  })

  it('lets the creator log in afterwards with the same password', async () => {
    const payload = body()
    await apply(payload)

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: payload.email, password: payload.password },
    })
    expect(login.statusCode).toBe(200)
  })

  it('gives two brands with the same name different slugs', async () => {
    const name = `Maison Été ${runId}`
    const first = body({ brandName: name })
    const second = body({ brandName: name })
    expect((await apply(first)).statusCode).toBe(201)
    expect((await apply(second)).statusCode).toBe(201)

    const brands = await prisma.brand.findMany({
      where: { user: { email: { in: [first.email as string, second.email as string] } } },
      orderBy: { createdAt: 'asc' },
    })
    const base = `maison-ete-${runId}`
    expect(brands.map((b) => b.slug)).toEqual([base, `${base}-2`])
  })

  it('rejects an email that is already used', async () => {
    const payload = body()
    expect((await apply(payload)).statusCode).toBe(201)

    const res = await apply({ ...payload, siret: nextSiret(), brandName: 'Autre marque' })
    expect(res.statusCode).toBe(409)
    expect(res.json().message).toBe('Email déjà utilisé')
  })

  it('rejects a SIRET that is already used, without creating a user', async () => {
    const first = body()
    expect((await apply(first)).statusCode).toBe(201)

    const second = body({ siret: first.siret })
    const res = await apply(second)
    expect(res.statusCode).toBe(409)
    expect(res.json().message).toBe('Ce SIRET est déjà enregistré')
    expect(await prisma.user.findUnique({ where: { email: second.email } })).toBeNull()
  })

  it.each([
    ['a SIRET that is not 14 digits', { siret: '1234567890123' }],
    ['a SIRET with letters', { siret: '1234567890123A' }],
    ['a password without a digit', { password: 'passwordonly' }],
    ['a password shorter than 8 characters', { password: 'pass1' }],
    ['an unknown country', { country: 'US' }],
    ['an invalid email', { email: 'not-an-email' }],
    ['a malformed birth date', { birthDate: '12/03/1994' }],
    ['a birth date that does not exist', { birthDate: '2000-02-31' }],
    ['a birth date in the future', { birthDate: '2999-01-01' }],
    ['an unknown designedBy', { designedBy: 'ROBOT' }],
    ['an unknown madeBy', { madeBy: 'NOWHERE' }],
    ['a camelCase designedBy', { designedBy: 'externalStudio' }],
    ['a camelCase madeBy', { madeBy: 'workshopInFrance' }],
    ['an application that is not attested', { hasAttested: false }],
    ['an empty brand name', { brandName: '' }],
  ])('rejects %s', async (_label, override) => {
    const payload = body(override)
    const res = await apply(payload)
    expect(res.statusCode).toBe(400)
    expect(await prisma.user.findUnique({ where: { email: payload.email as string } })).toBeNull()
  })

  it("ignores unexpected fields and never grants another role", async () => {
    const payload = body({ role: "ADMIN", isActive: true, credits: 9999 })
    const res = await apply(payload)
    expect(res.statusCode).toBe(201)

    const user = await prisma.user.findUniqueOrThrow({
      where: { email: payload.email },
      include: { brand: true },
    })
    expect(user.role).toBe("BRAND")
    expect(user.brand).toMatchObject({ isActive: false, credits: 0, status: "PENDING" })
  })

  it('rejects a missing field', async () => {
    const { phone: _phone, ...withoutPhone } = body()
    const res = await apply(withoutPhone)
    expect(res.statusCode).toBe(400)
  })

  it('leaves the existing POST /auth/register untouched', async () => {
    const email = `apply-register-${runId}@crx.fr`
    createdEmails.push(email)
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email, password: 'password123', role: 'BRAND' },
    })
    expect(res.statusCode).toBe(201)
    expect(res.json().data.accessToken).toBeUndefined() // register ne connecte toujours pas
  })
})
