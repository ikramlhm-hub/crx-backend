import { FastifyRequest, FastifyReply } from 'fastify'
import { ordersService } from './orders.service'

export const ordersController = {

  async createOrder(req: FastifyRequest, reply: FastifyReply) {
    try {
      const order = await ordersService.createOrder(
        req.user.userId,
        req.body as any
      )
      return reply.status(201).send({ success: true, data: order })
    } catch (err: any) {
      if (err.message === 'PRODUCT_NOT_FOUND') {
        return reply.status(404).send({ success: false, message: 'Produit introuvable' })
      }
      if (err.message === 'INSUFFICIENT_STOCK') {
        return reply.status(400).send({ success: false, message: 'Stock insuffisant' })
      }
      return reply.status(500).send({ success: false, message: 'Erreur serveur' })
    }
  },

  async getMyOrders(req: FastifyRequest, reply: FastifyReply) {
    try {
      const orders = await ordersService.getMyOrders(req.user.userId)
      return reply.status(200).send({ success: true, data: orders })
    } catch {
      return reply.status(500).send({ success: false, message: 'Erreur serveur' })
    }
  },

  async getOrderById(req: FastifyRequest, reply: FastifyReply) {
    const { id } = req.params as { id: string }
    try {
      const order = await ordersService.getOrderById(req.user.userId, id)
      return reply.status(200).send({ success: true, data: order })
    } catch (err: any) {
      if (err.message === 'ORDER_NOT_FOUND') {
        return reply.status(404).send({ success: false, message: 'Commande introuvable' })
      }
      return reply.status(500).send({ success: false, message: 'Erreur serveur' })
    }
  },

  async getBrandOrders(req: FastifyRequest, reply: FastifyReply) {
    try {
      const orders = await ordersService.getBrandOrders(req.user.userId)
      return reply.status(200).send({ success: true, data: orders })
    } catch (err: any) {
      if (err.message === 'BRAND_NOT_FOUND') {
        return reply.status(404).send({ success: false, message: 'Marque introuvable' })
      }
      return reply.status(500).send({ success: false, message: 'Erreur serveur' })
    }
  },

  async updateOrderStatus(req: FastifyRequest, reply: FastifyReply) {
    const { id } = req.params as { id: string }
    const { status } = req.body as any
    try {
      const order = await ordersService.updateOrderStatus(id, status)
      return reply.status(200).send({ success: true, data: order })
    } catch (err: any) {
      if (err.message === 'ORDER_NOT_FOUND') {
        return reply.status(404).send({ success: false, message: 'Commande introuvable' })
      }
      return reply.status(500).send({ success: false, message: 'Erreur serveur' })
    }
  },

  // ── App créateur ───────────────────────────────────────────────────────────
  async listCreatorOrders(req: FastifyRequest, reply: FastifyReply) {
    try {
      const { orders, nextCursor, counts } = await ordersService.listCreatorOrders(
        req.user.userId,
        req.query as any
      )
      return reply.status(200).send({ success: true, data: orders, nextCursor, meta: { counts } })
    } catch (err: any) {
      return creatorOrderError(err, reply)
    }
  },

  async getCreatorOrder(req: FastifyRequest, reply: FastifyReply) {
    const { id } = req.params as { id: string }
    try {
      const order = await ordersService.getCreatorOrder(req.user.userId, id)
      return reply.status(200).send({ success: true, data: order })
    } catch (err: any) {
      return creatorOrderError(err, reply)
    }
  },

  // L'app ne considère que 200 comme un succès, y compris sur POST : ce n'est pas une création.
  async shipCreatorOrder(req: FastifyRequest, reply: FastifyReply) {
    const { id } = req.params as { id: string }
    try {
      const order = await ordersService.shipCreatorOrder(req.user.userId, id, req.body as any)
      return reply.status(200).send({ success: true, data: order })
    } catch (err: any) {
      return creatorOrderError(err, reply)
    }
  }
}

function creatorOrderError(err: any, reply: FastifyReply) {
  switch (err.message) {
    case 'BRAND_NOT_FOUND':
      return reply.status(404).send({ success: false, message: 'Marque introuvable' })
    case 'ORDER_NOT_FOUND':
      return reply.status(404).send({ success: false, message: 'Commande introuvable' })
    case 'ORDER_NOT_SHIPPABLE':
      return reply.status(409).send({ success: false, message: "Cette commande n'est pas à expédier" })
    default:
      return reply.status(500).send({ success: false, message: 'Erreur serveur' })
  }
}
