import { FastifyRequest, FastifyReply } from 'fastify'
import { articlesService, CreateArticleInput, UpdateArticleInput } from './articles.service'
import { ArticleStatus } from './articles.mapper'

const ERRORS: Record<string, { status: number; message: string }> = {
  BRAND_NOT_FOUND: { status: 404, message: 'Marque introuvable' },
  ARTICLE_NOT_FOUND: { status: 404, message: 'Article introuvable' },
  NOT_CERTIFIED: { status: 400, message: 'Tu dois certifier que l’article respecte la charte CRX' },
  MATERIALS_NOT_100: { status: 400, message: 'La composition doit faire 100 %' },
  PRICE_TOO_HIGH: { status: 400, message: 'Le prix ne peut pas dépasser 10 000 €' },
  NO_STOCK: { status: 400, message: 'Il faut au moins une pièce en stock' },
  INVALID_PHOTOS: { status: 400, message: 'Photos invalides ou déjà utilisées' },
  ARTICLE_HAS_OPEN_ORDERS: {
    status: 409,
    message: 'Cet article a des commandes en cours : impossible de le supprimer',
  },
  ARTICLE_HAS_ORDERS: {
    status: 409,
    message: 'Cet article a déjà été commandé : mets-le hors ligne plutôt que de le supprimer',
  },
}

function sendError(req: FastifyRequest, reply: FastifyReply, err: any) {
  const known = ERRORS[err?.message]
  if (known) {
    return reply.status(known.status).send({ success: false, message: known.message })
  }
  req.log.error(err)
  return reply.status(500).send({ success: false, message: 'Erreur serveur' })
}

export const articlesController = {

  async listMyArticles(req: FastifyRequest, reply: FastifyReply) {
    const { status } = req.query as { status?: ArticleStatus }
    try {
      const articles = await articlesService.listMyArticles(req.user.userId, status)
      return reply.status(200).send({ success: true, data: articles })
    } catch (err) {
      return sendError(req, reply, err)
    }
  },

  async getArticle(req: FastifyRequest, reply: FastifyReply) {
    const { id } = req.params as { id: string }
    try {
      const article = await articlesService.getArticle(req.user.userId, id)
      return reply.status(200).send({ success: true, data: article })
    } catch (err) {
      return sendError(req, reply, err)
    }
  },

  async createArticle(req: FastifyRequest, reply: FastifyReply) {
    try {
      const article = await articlesService.createArticle(
        req.user.userId,
        req.body as CreateArticleInput
      )
      return reply.status(201).send({ success: true, data: article })
    } catch (err) {
      return sendError(req, reply, err)
    }
  },

  async updateArticle(req: FastifyRequest, reply: FastifyReply) {
    const { id } = req.params as { id: string }
    try {
      const article = await articlesService.updateArticle(
        req.user.userId,
        id,
        req.body as UpdateArticleInput
      )
      return reply.status(200).send({ success: true, data: article })
    } catch (err) {
      return sendError(req, reply, err)
    }
  },

  async setStatus(req: FastifyRequest, reply: FastifyReply) {
    const { id } = req.params as { id: string }
    const { status } = req.body as { status: ArticleStatus }
    try {
      const article = await articlesService.setStatus(req.user.userId, id, status)
      return reply.status(200).send({ success: true, data: article })
    } catch (err) {
      return sendError(req, reply, err)
    }
  },

  async deleteArticle(req: FastifyRequest, reply: FastifyReply) {
    const { id } = req.params as { id: string }
    try {
      await articlesService.deleteArticle(req.user.userId, id)
      return reply.status(200).send({ success: true, message: 'Article supprimé' })
    } catch (err) {
      return sendError(req, reply, err)
    }
  },
}
