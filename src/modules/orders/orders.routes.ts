import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { ordersController } from './orders.controller'
import { authenticate } from '../../middlewares/authenticate'
import { authorize } from '../../middlewares/authorize'

const orderParamsSchema = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', minLength: 1 } },
}

const shipBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['carrier', 'trackingNumber'],
  properties: {
    carrier: { type: 'string', minLength: 1, maxLength: 100, pattern: '\\S' },
    trackingNumber: { type: 'string', minLength: 1, maxLength: 100, pattern: '\\S' },
  },
}

export async function ordersRoutes(app: FastifyInstance) {

  // Consommateur — passer et consulter ses commandes
  app.post('/orders', {
    preHandler: [authenticate, authorize('CONSUMER')]
  }, (req: FastifyRequest, reply: FastifyReply) =>
    ordersController.createOrder(req, reply)
  )

  app.get('/orders/me', {
    preHandler: [authenticate, authorize('CONSUMER')]
  }, (req: FastifyRequest, reply: FastifyReply) =>
    ordersController.getMyOrders(req, reply)
  )

  app.get('/orders/:id', {
    preHandler: [authenticate, authorize('CONSUMER')]
  }, (req: FastifyRequest, reply: FastifyReply) =>
    ordersController.getOrderById(req, reply)
  )

  //Marque: voir les commandes qui la concernent
  app.get('/orders/brand', {
    preHandler: [authenticate, authorize('BRAND')]
  }, (req: FastifyRequest, reply: FastifyReply) =>
    ordersController.getBrandOrders(req, reply)
  )

  //Admin: mettre à jour le statut d'une commande
  app.patch('/orders/:id/status', {
    preHandler: [authenticate, authorize('ADMIN')]
  }, (req: FastifyRequest, reply: FastifyReply) =>
    ordersController.updateOrderStatus(req, reply)
  )

  // App créateur (cf. crx-app/docs/apis.md)
  app.get('/me/orders', {
    preHandler: [authenticate, authorize('BRAND')],
    schema: {
      querystring: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['toShip', 'inProduction', 'shipped', 'delivered'] },
          limit: { type: 'integer', minimum: 1, maximum: 50 },
          cursor: { type: 'string', minLength: 1 },
        },
      },
    },
  }, (req: FastifyRequest, reply: FastifyReply) =>
    ordersController.listCreatorOrders(req, reply)
  )

  app.get('/me/orders/:id', {
    preHandler: [authenticate, authorize('BRAND')],
    schema: { params: orderParamsSchema },
  }, (req: FastifyRequest, reply: FastifyReply) =>
    ordersController.getCreatorOrder(req, reply)
  )

  app.post('/me/orders/:id/ship', {
    preHandler: [authenticate, authorize('BRAND')],
    schema: { params: orderParamsSchema, body: shipBodySchema },
  }, (req: FastifyRequest, reply: FastifyReply) =>
    ordersController.shipCreatorOrder(req, reply)
  )
}
