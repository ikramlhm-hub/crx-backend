import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { meController } from './me.controller'
import { authenticate } from '../../middlewares/authenticate'
import { authorize } from '../../middlewares/authorize'

export async function meRoutes(app: FastifyInstance) {

  app.get('/me', {
    preHandler: [authenticate, authorize('BRAND')],
  }, (req: FastifyRequest, reply: FastifyReply) =>
    meController.getMe(req, reply)
  )
}
