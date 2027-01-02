import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { DevicePlatform } from '@prisma/client'
import { meController } from './me.controller'
import { PASSWORD_RULES } from '../auth/auth.schemas'
import { authenticate } from '../../middlewares/authenticate'
import { authorize } from '../../middlewares/authorize'

export async function meRoutes(app: FastifyInstance) {

  app.get('/me', {
    preHandler: [authenticate, authorize('BRAND')],
  }, (req: FastifyRequest, reply: FastifyReply) =>
    meController.getMe(req, reply)
  )

  // Compte bancaire de versement : l'IBAN est toujours renvoyé masqué
  app.get('/me/bank-account', {
    preHandler: [authenticate, authorize('BRAND')],
  }, (req: FastifyRequest, reply: FastifyReply) =>
    meController.getBankAccount(req, reply)
  )

  app.put('/me/bank-account', {
    preHandler: [authenticate, authorize('BRAND')],
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['holderName', 'iban'],
        properties: {
          holderName: { type: 'string', maxLength: 100, pattern: '\\S' },
          iban: { type: 'string', minLength: 1, maxLength: 50 },
          bic: { type: 'string', maxLength: 15 },
        },
      },
    },
  }, (req: FastifyRequest, reply: FastifyReply) =>
    meController.saveBankAccount(req, reply)
  )

  // Réglages de l'app créateur (pour l'instant : notifications de commandes)
  app.patch('/me/settings', {
    preHandler: [authenticate, authorize('BRAND')],
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['orderNotificationsEnabled'],
        properties: { orderNotificationsEnabled: { type: 'boolean' } },
      },
    },
  }, (req: FastifyRequest, reply: FastifyReply) =>
    meController.updateSettings(req, reply)
  )

  // Changement de mot de passe : tout utilisateur connecté, pas seulement les créateurs
  app.put('/me/password', {
    preHandler: [authenticate],
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['currentPassword', 'newPassword'],
        properties: {
          currentPassword: { type: 'string', minLength: 1, maxLength: 200 },
          newPassword: PASSWORD_RULES,
        },
      },
    },
  }, (req: FastifyRequest, reply: FastifyReply) =>
    meController.changePassword(req, reply)
  )

  // Enregistre l'appareil pour les notifications push (appelé au démarrage de l'app)
  app.post('/me/devices', {
    preHandler: [authenticate, authorize('BRAND')],
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['pushToken', 'platform'],
        properties: {
          pushToken: { type: 'string', minLength: 1, maxLength: 1024 },
          // Valeurs identiques à celles de la base (enum Prisma), sans conversion
          platform: { type: 'string', enum: Object.values(DevicePlatform) },
        },
      },
    },
  }, (req: FastifyRequest, reply: FastifyReply) =>
    meController.registerDevice(req, reply)
  )
}
