import { FastifyRequest, FastifyReply } from 'fastify'
import { meService } from './me.service'

export const meController = {

  async getMe(req: FastifyRequest, reply: FastifyReply) {
    try {
      const me = await meService.getMe(req.user.userId)
      return reply.status(200).send({ success: true, data: me })
    } catch (err: any) {
      if (err.message === 'BRAND_NOT_FOUND') {
        return reply.status(404).send({ success: false, message: 'Marque introuvable' })
      }
      req.log.error(err)
      return reply.status(500).send({ success: false, message: 'Erreur serveur' })
    }
  },
}
