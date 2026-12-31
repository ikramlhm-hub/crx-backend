import { FastifyRequest, FastifyReply } from 'fastify'
import { uploadsService, ALLOWED_PHOTO_TYPES } from './uploads.service'

export const uploadsController = {

  async uploadPhoto(req: FastifyRequest, reply: FastifyReply) {
    let buffer: Buffer

    try {
      const file = await req.file()

      if (!file) {
        return reply.status(400).send({ success: false, message: 'Aucun fichier reçu' })
      }

      if (!ALLOWED_PHOTO_TYPES.includes(file.mimetype)) {
        return reply.status(415).send({
          success: false,
          message: 'Format non supporté (JPEG, PNG, WebP ou HEIC)',
        })
      }

      buffer = await file.toBuffer()
    } catch (err: any) {
      if (err.code === 'FST_REQ_FILE_TOO_LARGE') {
        return reply.status(413).send({ success: false, message: 'Photo trop lourde (10 Mo max)' })
      }
      if (err.code === 'FST_INVALID_MULTIPART_CONTENT_TYPE') {
        return reply.status(400).send({ success: false, message: 'La requête doit être en multipart/form-data' })
      }
      return reply.status(400).send({ success: false, message: 'Fichier invalide' })
    }

    try {
      const photo = await uploadsService.uploadPhoto(req.user.userId, buffer)
      return reply.status(201).send({ success: true, data: photo })
    } catch (err: any) {
      if (err.message === 'BRAND_NOT_FOUND') {
        return reply.status(404).send({ success: false, message: 'Marque introuvable' })
      }
      if (err.message === 'STORAGE_NOT_CONFIGURED') {
        req.log.error('CLOUDINARY_URL manquant')
        return reply.status(503).send({ success: false, message: 'Stockage indisponible' })
      }
      req.log.error(err)
      return reply.status(500).send({ success: false, message: 'Erreur serveur' })
    }
  },
}
