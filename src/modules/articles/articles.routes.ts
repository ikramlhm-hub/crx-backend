import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { ArticleCategory, Audience, MadeBy, ParcelSize, PreparationDelay } from '@prisma/client'
import { articlesController } from './articles.controller'
import { SIZES } from './articles.mapper'
import { MAX_PRICE_CENTS } from './articles.service'
import { authenticate } from '../../middlewares/authenticate'
import { authorize } from '../../middlewares/authorize'

const createArticleSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'photoIds', 'name', 'category', 'audience', 'materials', 'madeBy', 'madeIn',
    'priceCents', 'stock', 'preparationDelay', 'parcelSize', 'hasCertified',
  ],
  properties: {
    photoIds: {
      type: 'array', minItems: 2, maxItems: 8, uniqueItems: true,
      items: { type: 'string', minLength: 1 },
    },
    name: { type: 'string', minLength: 1, maxLength: 100 },
    // Valeurs identiques à celles de la base (enums Prisma), sans conversion
    category: { type: 'string', enum: Object.values(ArticleCategory) },
    audience: { type: 'string', enum: Object.values(Audience) },
    description: { type: 'string', maxLength: 600 },
    materials: {
      type: 'array', minItems: 1, maxItems: 10,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['material', 'percent'],
        properties: {
          material: { type: 'string', minLength: 1, maxLength: 50 },
          percent: { type: 'integer', minimum: 1, maximum: 100 },
        },
      },
    },
    madeBy: { type: 'string', enum: Object.values(MadeBy) },
    madeIn: { type: 'string', minLength: 1, maxLength: 100 },
    priceCents: { type: 'integer', minimum: 1, maximum: MAX_PRICE_CENTS },
    stock: {
      type: 'object',
      minProperties: 1,
      propertyNames: { enum: [...SIZES] },
      additionalProperties: { type: 'integer', minimum: 0, maximum: 9999 },
    },
    preparationDelay: { type: 'string', enum: Object.values(PreparationDelay) },
    parcelSize: { type: 'string', enum: Object.values(ParcelSize) },
    hasCertified: { type: 'boolean', const: true },
  },
}

export async function articlesRoutes(app: FastifyInstance) {

  app.get('/me/articles', {
    preHandler: [authenticate, authorize('BRAND')],
    schema: {
      querystring: {
        type: 'object',
        properties: { status: { type: 'string', enum: ['live', 'offline'] } },
      },
    },
  }, (req: FastifyRequest, reply: FastifyReply) =>
    articlesController.listMyArticles(req, reply)
  )

  app.post('/me/articles', {
    preHandler: [authenticate, authorize('BRAND')],
    schema: { body: createArticleSchema },
  }, (req: FastifyRequest, reply: FastifyReply) =>
    articlesController.createArticle(req, reply)
  )
}
