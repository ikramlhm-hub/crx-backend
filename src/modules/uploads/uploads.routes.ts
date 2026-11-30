import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import multipart from '@fastify/multipart'
import { uploadsController } from './uploads.controller'
import { MAX_PHOTO_BYTES } from './uploads.service'
import { authenticate } from '../../middlewares/authenticate'
import { authorize } from '../../middlewares/authorize'

export async function uploadsRoutes(app: FastifyInstance) {

  // Enregistré ici (plugin encapsulé) : seules les routes d'upload acceptent le multipart
  await app.register(multipart, {
    limits: { fileSize: MAX_PHOTO_BYTES, files: 1 },
  })

  app.post('/uploads/photos', {
    preHandler: [authenticate, authorize('BRAND')]
  }, (req: FastifyRequest, reply: FastifyReply) =>
    uploadsController.uploadPhoto(req, reply)
  )
}
