import { FastifyRequest, FastifyReply } from 'fastify'
import { DevicePlatform } from '@prisma/client'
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

  async updateSettings(req: FastifyRequest, reply: FastifyReply) {
    try {
      const settings = await meService.updateSettings(
        req.user.userId,
        req.body as { orderNotificationsEnabled: boolean }
      )
      return reply.status(200).send({ success: true, data: settings })
    } catch (err) {
      req.log.error(err)
      return reply.status(500).send({ success: false, message: 'Erreur serveur' })
    }
  },

  async changePassword(req: FastifyRequest, reply: FastifyReply) {
    const { currentPassword, newPassword } = req.body as { currentPassword: string; newPassword: string }
    try {
      await meService.changePassword(req.user.userId, currentPassword, newPassword)
      return reply.status(200).send({ success: true, message: 'Mot de passe modifié' })
    } catch (err: any) {
      // 400 et pas 401 : l'app tente un refresh du token sur chaque 401, ce qui masquerait l'erreur
      if (err.message === 'INVALID_CURRENT_PASSWORD') {
        return reply.status(400).send({ success: false, message: 'Mot de passe actuel incorrect' })
      }
      if (err.message === 'SAME_PASSWORD') {
        return reply.status(400).send({ success: false, message: 'Le nouveau mot de passe doit être différent' })
      }
      if (err.message === 'USER_NOT_FOUND') {
        return reply.status(404).send({ success: false, message: 'Utilisateur introuvable' })
      }
      req.log.error(err)
      return reply.status(500).send({ success: false, message: 'Erreur serveur' })
    }
  },

  async registerDevice(req: FastifyRequest, reply: FastifyReply) {
    try {
      const device = await meService.registerDevice(
        req.user.userId,
        req.body as { pushToken: string; platform: DevicePlatform }
      )
      return reply.status(200).send({ success: true, data: device })
    } catch (err) {
      req.log.error(err)
      return reply.status(500).send({ success: false, message: 'Erreur serveur' })
    }
  },
}
