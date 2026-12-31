import { randomUUID } from 'crypto'
import { v2 as cloudinary, UploadApiResponse } from 'cloudinary'

export interface StoredFile {
  url: string
  publicId: string
  width?: number
  height?: number
}

export interface PhotoStorage {
  upload(file: Buffer, options: { folder: string }): Promise<StoredFile>
  delete(publicId: string): Promise<void>
}

const cloudinaryStorage: PhotoStorage = {
  upload(file, { folder }) {
    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        { folder, resource_type: 'image' },
        (err?: unknown, result?: UploadApiResponse) => {
          if (err || !result) return reject(err ?? new Error('UPLOAD_FAILED'))
          resolve({
            url: result.secure_url,
            publicId: result.public_id,
            width: result.width,
            height: result.height,
          })
        }
      )
      stream.end(file)
    })
  },

  async delete(publicId) {
    // invalidate : purge aussi le cache CDN, sinon l'URL reste accessible un moment après la suppression
    await cloudinary.uploader.destroy(publicId, { resource_type: 'image', invalidate: true })
  },
}

const memoryStorage: PhotoStorage = {
  async upload(_file, { folder }) {
    const publicId = `${folder}/${randomUUID()}`
    return { url: `https://storage.test/${publicId}.jpg`, publicId }
  },
  async delete() {},
}

export function getStorage(): PhotoStorage {
  if (process.env.NODE_ENV === 'test') return memoryStorage
  if (!process.env.CLOUDINARY_URL) throw new Error('STORAGE_NOT_CONFIGURED')
  return cloudinaryStorage
}
