import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { createHash } from 'crypto'
import { buildApp } from '../src/app'
import { prisma } from '../src/lib/prisma'
import { testOutbox } from '../src/emails/passwordReset'

const app = buildApp()
const runId = Date.now()
const PASSWORD = 'password123'

describe('Account settings, password and devices', () => {
  const createdEmails: string[] = []
  let counter = 0

  async function register(role: 'BRAND' | 'CONSUMER', label: string) {
    const email = `acct-${label}-${runId}-${counter++}@crx.fr`
    createdEmails.push(email)
    await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email, password: PASSWORD, role } })
    return email
  }

  async function login(email: string, password = PASSWORD) {
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } })
    return res
  }

  async function session(role: 'BRAND' | 'CONSUMER' = 'BRAND', label = 'user') {
    const email = await register(role, label)
    const data = (await login(email)).json().data
    return { email, accessToken: data.accessToken as string, refreshToken: data.refreshToken as string }
  }

  function call(method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, token?: string, payload?: object) {
    return app.inject({
      method,
      url: `/api${url}`,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      ...(payload && { payload }),
    })
  }

  function tokenFromLink(link: string) {
    return new URL(link).searchParams.get('token')!
  }

  beforeAll(async () => {
    await app.ready()
  })

  beforeEach(() => {
    testOutbox.length = 0
  })

  afterAll(async () => {
    const users = await prisma.user.findMany({ where: { email: { in: createdEmails } } })
    const userIds = users.map((u) => u.id)
    await prisma.refreshToken.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.brand.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.user.deleteMany({ where: { id: { in: userIds } } }) // supprime aussi appareils et jetons de reset
    await app.close()
    await prisma.$disconnect()
  })

  describe('PATCH /me/settings', () => {
    it('turns order notifications off and on, and /me reflects it', async () => {
      const { accessToken } = await session()

      const off = await call('PATCH', '/me/settings', accessToken, { orderNotificationsEnabled: false })
      expect(off.statusCode).toBe(200)
      expect(off.json().data).toEqual({ orderNotificationsEnabled: false })
      expect((await call('GET', '/me', accessToken)).json().data.orderNotificationsEnabled).toBe(false)

      const on = await call('PATCH', '/me/settings', accessToken, { orderNotificationsEnabled: true })
      expect(on.json().data).toEqual({ orderNotificationsEnabled: true })
      expect((await call('GET', '/me', accessToken)).json().data.orderNotificationsEnabled).toBe(true)
    })

    it.each([
      ['a non-boolean value', { orderNotificationsEnabled: 'no' }],
      ['an empty body', {}],
    ])('rejects %s', async (_label, payload) => {
      const { accessToken } = await session()
      expect((await call('PATCH', '/me/settings', accessToken, payload)).statusCode).toBe(400)
    })

    it('requires authentication and the BRAND role', async () => {
      expect((await call('PATCH', '/me/settings', undefined, { orderNotificationsEnabled: false })).statusCode).toBe(401)
      const { accessToken } = await session('CONSUMER')
      expect((await call('PATCH', '/me/settings', accessToken, { orderNotificationsEnabled: false })).statusCode).toBe(403)
    })
  })

  describe('PUT /me/password', () => {
    it('changes the password: the new one works, the old one does not', async () => {
      const { email, accessToken } = await session()
      const res = await call('PUT', '/me/password', accessToken, { currentPassword: PASSWORD, newPassword: 'newpassword9' })

      expect(res.statusCode).toBe(200)
      expect(res.json().message).toBe('Mot de passe modifié')
      expect((await login(email, 'newpassword9')).statusCode).toBe(200)
      expect((await login(email, PASSWORD)).statusCode).toBe(401)
    })

    it('answers 400 (not 401) when the current password is wrong', async () => {
      // 401 déclencherait le refresh automatique du token côté app
      const { email, accessToken } = await session()
      const res = await call('PUT', '/me/password', accessToken, { currentPassword: 'wrongpass1', newPassword: 'newpassword9' })

      expect(res.statusCode).toBe(400)
      expect(res.json().message).toBe('Mot de passe actuel incorrect')
      expect((await login(email)).statusCode).toBe(200) // inchangé
    })

    it.each([
      ['the same password', { currentPassword: PASSWORD, newPassword: PASSWORD }],
      ['a new password without a digit', { currentPassword: PASSWORD, newPassword: 'onlyletters' }],
      ['a new password shorter than 8 characters', { currentPassword: PASSWORD, newPassword: 'abc1' }],
      ['a missing field', { newPassword: 'newpassword9' }],
    ])('rejects %s', async (_label, payload) => {
      const { accessToken } = await session()
      expect((await call('PUT', '/me/password', accessToken, payload)).statusCode).toBe(400)
    })

    it('works for consumers too, and requires authentication', async () => {
      const { accessToken } = await session('CONSUMER')
      const ok = await call('PUT', '/me/password', accessToken, { currentPassword: PASSWORD, newPassword: 'newpassword9' })
      expect(ok.statusCode).toBe(200)

      expect((await call('PUT', '/me/password', undefined, { currentPassword: PASSWORD, newPassword: 'newpassword9' })).statusCode).toBe(401)
    })
  })

  describe('POST /auth/forgot-password and /auth/reset-password', () => {
    const GENERIC = 'Si un compte existe avec cet email, un lien de réinitialisation vient d’être envoyé'

    it('answers the same way for an unknown email and sends nothing', async () => {
      const res = await call('POST', '/auth/forgot-password', undefined, { email: `nobody-${runId}@crx.fr` })
      expect(res.statusCode).toBe(200)
      expect(res.json().message).toBe(GENERIC)
      expect(testOutbox).toHaveLength(0)
    })

    it('emails a reset link and stores only the hash of the token', async () => {
      const email = await register('BRAND', 'forgot')
      const res = await call('POST', '/auth/forgot-password', undefined, { email })

      expect(res.statusCode).toBe(200)
      expect(res.json().message).toBe(GENERIC) // même message que pour un email inconnu
      expect(testOutbox).toHaveLength(1)
      expect(testOutbox[0].to).toBe(email)
      expect(testOutbox[0].link).toMatch(/^https:\/\/.+\?token=[0-9a-f]{64}$/)

      const token = tokenFromLink(testOutbox[0].link)
      const user = await prisma.user.findUniqueOrThrow({ where: { email } })
      const rows = await prisma.passwordResetToken.findMany({ where: { userId: user.id } })
      expect(rows).toHaveLength(1)
      expect(rows[0].tokenHash).toBe(createHash('sha256').update(token).digest('hex'))
      expect(rows[0].tokenHash).not.toBe(token)
      expect(rows[0].expiresAt.getTime()).toBeGreaterThan(Date.now() + 59 * 60 * 1000)
    })

    it('resets the password, closes every session and burns the link', async () => {
      const { email, refreshToken } = await session('BRAND', 'reset')
      await call('POST', '/auth/forgot-password', undefined, { email })
      const token = tokenFromLink(testOutbox[0].link)

      const reset = await call('POST', '/auth/reset-password', undefined, { token, newPassword: 'brandnew42' })
      expect(reset.statusCode).toBe(200)
      expect(reset.json().message).toBe('Mot de passe modifié')

      expect((await login(email, 'brandnew42')).statusCode).toBe(200)
      expect((await login(email, PASSWORD)).statusCode).toBe(401)

      // la session ouverte avant la réinitialisation est fermée
      const refreshed = await call('POST', '/auth/refresh', undefined, { refreshToken })
      expect(refreshed.statusCode).toBe(401)

      // le lien ne sert qu'une fois
      const again = await call('POST', '/auth/reset-password', undefined, { token, newPassword: 'another123' })
      expect(again.statusCode).toBe(400)
      expect(again.json().message).toBe('Lien invalide ou expiré')
    })

    it('rejects an unknown token', async () => {
      const res = await call('POST', '/auth/reset-password', undefined, { token: 'a'.repeat(64), newPassword: 'brandnew42' })
      expect(res.statusCode).toBe(400)
      expect(res.json().message).toBe('Lien invalide ou expiré')
    })

    it('rejects an expired link', async () => {
      const email = await register('BRAND', 'expired')
      await call('POST', '/auth/forgot-password', undefined, { email })
      const token = tokenFromLink(testOutbox[0].link)
      const user = await prisma.user.findUniqueOrThrow({ where: { email } })
      await prisma.passwordResetToken.updateMany({ where: { userId: user.id }, data: { expiresAt: new Date(Date.now() - 1000) } })

      const res = await call('POST', '/auth/reset-password', undefined, { token, newPassword: 'brandnew42' })
      expect(res.statusCode).toBe(400)
      expect((await login(email)).statusCode).toBe(200) // mot de passe inchangé
    })

    it('keeps the link usable after a weak password is refused', async () => {
      const email = await register('BRAND', 'weak')
      await call('POST', '/auth/forgot-password', undefined, { email })
      const token = tokenFromLink(testOutbox[0].link)

      expect((await call('POST', '/auth/reset-password', undefined, { token, newPassword: 'nodigitshere' })).statusCode).toBe(400)
      expect((await call('POST', '/auth/reset-password', undefined, { token, newPassword: 'withdigit1' })).statusCode).toBe(200)
    })

    it('sends at most one email per minute per account', async () => {
      const email = await register('BRAND', 'cooldown')
      await call('POST', '/auth/forgot-password', undefined, { email })
      const second = await call('POST', '/auth/forgot-password', undefined, { email })

      expect(second.statusCode).toBe(200) // même réponse
      expect(testOutbox).toHaveLength(1)
    })

    it('only keeps the newest link valid', async () => {
      const email = await register('BRAND', 'newest')
      await call('POST', '/auth/forgot-password', undefined, { email })
      const oldToken = tokenFromLink(testOutbox[0].link)

      // on simule l'écoulement du délai d'une minute
      const user = await prisma.user.findUniqueOrThrow({ where: { email } })
      await prisma.passwordResetToken.updateMany({ where: { userId: user.id }, data: { createdAt: new Date(Date.now() - 120_000) } })

      await call('POST', '/auth/forgot-password', undefined, { email })
      expect(testOutbox).toHaveLength(2)
      const newToken = tokenFromLink(testOutbox[1].link)

      expect((await call('POST', '/auth/reset-password', undefined, { token: oldToken, newPassword: 'brandnew42' })).statusCode).toBe(400)
      expect((await call('POST', '/auth/reset-password', undefined, { token: newToken, newPassword: 'brandnew42' })).statusCode).toBe(200)
    })

    it('validates the input', async () => {
      expect((await call('POST', '/auth/forgot-password', undefined, { email: 'not-an-email' })).statusCode).toBe(400)
      expect((await call('POST', '/auth/forgot-password', undefined, {})).statusCode).toBe(400)
      expect((await call('POST', '/auth/reset-password', undefined, { token: 'short', newPassword: 'brandnew42' })).statusCode).toBe(400)
    })
  })

  describe('POST /me/devices', () => {
    const pushToken = () => `push-${runId}-${counter++}`

    it('registers a device', async () => {
      const { email, accessToken } = await session()
      const token = pushToken()
      const res = await call('POST', '/me/devices', accessToken, { pushToken: token, platform: 'IOS' })

      expect(res.statusCode).toBe(200)
      expect(res.json().data).toMatchObject({ platform: 'IOS' })
      const device = await prisma.device.findUniqueOrThrow({ where: { pushToken: token }, include: { user: true } })
      expect(device.user.email).toBe(email)
      expect(device.platform).toBe('IOS')
    })

    it('is idempotent: the same token is stored once', async () => {
      const { accessToken } = await session()
      const token = pushToken()
      const first = await call('POST', '/me/devices', accessToken, { pushToken: token, platform: 'ANDROID' })
      const second = await call('POST', '/me/devices', accessToken, { pushToken: token, platform: 'ANDROID' })

      expect(second.statusCode).toBe(200)
      expect(second.json().data.id).toBe(first.json().data.id)
      expect(await prisma.device.count({ where: { pushToken: token } })).toBe(1)
    })

    it('moves a token to the account that registers it last', async () => {
      const a = await session()
      const b = await session()
      const token = pushToken()
      await call('POST', '/me/devices', a.accessToken, { pushToken: token, platform: 'ANDROID' })
      await call('POST', '/me/devices', b.accessToken, { pushToken: token, platform: 'ANDROID' })

      const device = await prisma.device.findUniqueOrThrow({ where: { pushToken: token }, include: { user: true } })
      expect(device.user.email).toBe(b.email)
    })

    it.each([
      ['a lowercase platform', { pushToken: 'abc', platform: 'ios' }],
      ['an unknown platform', { pushToken: 'abc', platform: 'WINDOWS' }],
      ['a missing token', { platform: 'IOS' }],
      ['an empty token', { pushToken: '', platform: 'IOS' }],
    ])('rejects %s', async (_label, payload) => {
      const { accessToken } = await session()
      expect((await call('POST', '/me/devices', accessToken, payload)).statusCode).toBe(400)
    })

    it('requires authentication and the BRAND role', async () => {
      expect((await call('POST', '/me/devices', undefined, { pushToken: 'abc', platform: 'IOS' })).statusCode).toBe(401)
      const { accessToken } = await session('CONSUMER')
      expect((await call('POST', '/me/devices', accessToken, { pushToken: 'abc', platform: 'IOS' })).statusCode).toBe(403)
    })
  })
})
