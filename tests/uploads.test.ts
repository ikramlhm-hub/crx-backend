import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { buildApp } from '../src/app'
import { prisma } from '../src/lib/prisma'

const app = buildApp()

function multipartBody(file: { name: string; type: string; content: Buffer }) {
  const boundary = '----crxtestboundary'
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${file.name}"\r\n` +
      `Content-Type: ${file.type}\r\n\r\n`
    ),
    file.content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  return { payload, contentType: `multipart/form-data; boundary=${boundary}` }
}

async function login(email: string, password: string) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { email, password },
  })
  return res.json().data.accessToken as string
}

const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])

describe('Uploads module', () => {
  let brandToken: string
  const createdPhotoIds: string[] = []

  beforeAll(async () => {
    await app.ready()
    brandToken = await login('createur@crx.fr', 'password123') // compte du seed
  })

  afterAll(async () => {
    await prisma.photo.deleteMany({ where: { id: { in: createdPhotoIds } } })
    await app.close()
    await prisma.$disconnect()
  })

  it('uploads a photo and returns its id and url', async () => {
    const { payload, contentType } = multipartBody({
      name: 'photo.jpg', type: 'image/jpeg', content: fakeJpeg,
    })

    const response = await app.inject({
      method: 'POST',
      url: '/api/uploads/photos',
      headers: { authorization: `Bearer ${brandToken}`, 'content-type': contentType },
      payload,
    })

    expect(response.statusCode).toBe(201)

    const body = response.json()
    expect(body.success).toBe(true)
    expect(typeof body.data.id).toBe('string')
    expect(body.data.url).toMatch(/^https:\/\//)
    createdPhotoIds.push(body.data.id)

    const photo = await prisma.photo.findUnique({ where: { id: body.data.id } })
    expect(photo).not.toBeNull()
    expect(photo!.productId).toBeNull()
  })

  it('rejects a file that is not an image', async () => {
    const { payload, contentType } = multipartBody({
      name: 'doc.pdf', type: 'application/pdf', content: Buffer.from('%PDF-1.4'),
    })

    const response = await app.inject({
      method: 'POST',
      url: '/api/uploads/photos',
      headers: { authorization: `Bearer ${brandToken}`, 'content-type': contentType },
      payload,
    })

    expect(response.statusCode).toBe(415)
  })

  it('rejects a request that is not multipart', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/uploads/photos',
      headers: { authorization: `Bearer ${brandToken}` },
      payload: { file: 'nope' },
    })

    expect(response.statusCode).toBe(400)
  })

  it('requires authentication', async () => {
    const { payload, contentType } = multipartBody({
      name: 'photo.jpg', type: 'image/jpeg', content: fakeJpeg,
    })

    const response = await app.inject({
      method: 'POST',
      url: '/api/uploads/photos',
      headers: { 'content-type': contentType },
      payload,
    })

    expect(response.statusCode).toBe(401)
  })

  it('refuses consumers', async () => {
    const email = `consumer-upload-${Date.now()}@crx.fr`
    await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email, password: 'password123', role: 'CONSUMER' },
    })
    const consumerToken = await login(email, 'password123')

    const { payload, contentType } = multipartBody({
      name: 'photo.jpg', type: 'image/jpeg', content: fakeJpeg,
    })

    const response = await app.inject({
      method: 'POST',
      url: '/api/uploads/photos',
      headers: { authorization: `Bearer ${consumerToken}`, 'content-type': contentType },
      payload,
    })

    expect(response.statusCode).toBe(403)
  })
})
