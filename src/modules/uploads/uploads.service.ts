import { prisma } from '../../lib/prisma'
import { getStorage } from '../../lib/storage'

export const ALLOWED_PHOTO_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024 // limite d'un fichier sur le plan gratuit Cloudinary

export const uploadsService = {

  async uploadPhoto(userId: string, file: Buffer) {
    const brand = await prisma.brand.findUnique({ where: { userId } })

    if (!brand) {
      throw new Error('BRAND_NOT_FOUND')
    }

    const stored = await getStorage().upload(file, {
      folder: `crx/articles/${brand.id}`,
    })

    const photo = await prisma.photo.create({
      data: {
        brandId: brand.id,
        url: stored.url,
        publicId: stored.publicId,
        width: stored.width,
        height: stored.height,
      },
    })

    return { id: photo.id, url: photo.url }
  },
}
