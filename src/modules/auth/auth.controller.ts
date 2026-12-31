import { FastifyRequest, FastifyReply } from 'fastify'
import { authService } from './auth.service'
import { RegisterInput, LoginInput, ApplyInput } from './auth.schemas'

export const authController = {

  // Même réponse que l'email existe ou non : on ne révèle pas quels comptes existent
  async forgotPassword(req: FastifyRequest<{ Body: { email: string } }>, reply: FastifyReply) {
    try {
      await authService.forgotPassword(req.body.email)
      return reply.status(200).send({
        success: true,
        message: 'Si un compte existe avec cet email, un lien de réinitialisation vient d’être envoyé',
      })
    } catch (err) {
      req.log.error(err)
      return reply.status(500).send({ success: false, message: 'Erreur serveur' })
    }
  },

  async resetPassword(
    req: FastifyRequest<{ Body: { token: string; newPassword: string } }>,
    reply: FastifyReply
  ) {
    try {
      await authService.resetPassword(req.body.token, req.body.newPassword)
      return reply.status(200).send({ success: true, message: 'Mot de passe modifié' })
    } catch (err: any) {
      if (err.message === 'INVALID_RESET_TOKEN') {
        return reply.status(400).send({ success: false, message: 'Lien invalide ou expiré' })
      }
      req.log.error(err)
      return reply.status(500).send({ success: false, message: 'Erreur serveur' })
    }
  },

  async apply(req: FastifyRequest<{ Body: ApplyInput }>, reply: FastifyReply) {
    try {
      const result = await authService.apply(req.body)
      return reply.status(201).send({ success: true, data: result })
    } catch (err: any) {
      if (err.message === 'EMAIL_ALREADY_EXISTS') {
        return reply.status(409).send({ success: false, message: 'Email déjà utilisé' })
      }
      if (err.message === 'SIRET_ALREADY_USED') {
        return reply.status(409).send({ success: false, message: 'Ce SIRET est déjà enregistré' })
      }
      if (err.message === 'INVALID_BIRTH_DATE') {
        return reply.status(400).send({ success: false, message: 'Date de naissance invalide' })
      }
      req.log.error(err)
      return reply.status(500).send({ success: false, message: 'Erreur serveur' })
    }
  },

  async register(req: FastifyRequest<{ Body: RegisterInput }>, reply: FastifyReply) {
    try {
      const user = await authService.register(req.body)
      return reply.status(201).send({ success: true, data: user })
    } catch (err: any) {
      if (err.message === 'EMAIL_ALREADY_EXISTS') {
        return reply.status(409).send({ success: false, message: 'Email déjà utilisé' })
      }
      return reply.status(500).send({ success: false, message: 'Erreur serveur' })
    }
  },

  async login(req: FastifyRequest<{ Body: LoginInput }>, reply: FastifyReply) {
    try {
      const result = await authService.login(req.body)
      return reply.status(200).send({ success: true, data: result })
    } catch (err: any) {
      if (err.message === 'INVALID_CREDENTIALS') {
        return reply.status(401).send({ success: false, message: 'Email ou mot de passe incorrect' })
      }
      return reply.status(500).send({ success: false, message: 'Erreur serveur' })
    }
  },

  async logout(req: FastifyRequest<{ Body: { refreshToken: string } }>, reply: FastifyReply) {
    try {
      await authService.logout(req.body.refreshToken)
      return reply.status(200).send({ success: true, message: 'Déconnecté' })
    } catch {
      return reply.status(500).send({ success: false, message: 'Erreur serveur' })
    }
  },

  async refresh(req: FastifyRequest<{ Body: { refreshToken: string } }>, reply: FastifyReply) {
    try {
      const result = await authService.refresh(req.body.refreshToken)
      return reply.status(200).send({ success: true, data: result })
    } catch (err: any) {
      if (err.message === 'INVALID_REFRESH_TOKEN') {
        return reply.status(401).send({ success: false, message: 'Token invalide ou expiré' })
      }
      return reply.status(500).send({ success: false, message: 'Erreur serveur' })
    }
  }
}