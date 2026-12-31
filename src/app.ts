import 'dotenv/config' // doit rester le premier import : les modules suivants lisent process.env au chargement
import Fastify from 'fastify'
import cors from '@fastify/cors'
import { authRoutes } from './modules/auth/auth.routes'
import { brandsRoutes } from './modules/brands/brands.routes'
import { productsRoutes } from './modules/products/products.routes'
import { ordersRoutes } from './modules/orders/orders.routes'
import { creditsRoutes } from './modules/credits/credits.routes'
import { adminRoutes } from './modules/admin/admin.routes'
import { newsletterRoutes } from './modules/newsletter/newsletter.routes'
import { uploadsRoutes } from './modules/uploads/uploads.routes'
import { meRoutes } from './modules/me/me.routes'
import { articlesRoutes } from './modules/articles/articles.routes'
import { startCreditsCron } from './jobs/creditsCron'

export function buildApp() {
  const app = Fastify({
    logger: process.env.NODE_ENV !== 'test',
  })

  app.register(cors, {
    origin: [
      'http://localhost:3000',
      'https://crx-market.fr',
      'https://www.crx-market.fr',
      /\.vercel\.app$/,
    ],
    credentials: true,
  })

  app.register(authRoutes, { prefix: '/api' })
  app.register(brandsRoutes, { prefix: '/api' })
  app.register(productsRoutes, { prefix: '/api' })
  app.register(ordersRoutes, { prefix: '/api' })
  app.register(creditsRoutes, { prefix: '/api' })
  app.register(adminRoutes, { prefix: '/api' })
  app.register(newsletterRoutes, { prefix: '/api' })
  app.register(uploadsRoutes, { prefix: '/api' })
  app.register(meRoutes, { prefix: '/api' })
  app.register(articlesRoutes, { prefix: '/api' })

  app.get('/health', async () => {
    return { status: 'ok', project: 'CRX Backend' }
  })

  return app
}

const start = async () => {
  const app = buildApp()

  try {
    startCreditsCron()

    await app.listen({
      port: Number(process.env.PORT) || 3001,
      host: '0.0.0.0',
    })
  } catch (err) {
    app.log.error(err)
    process.exit(1)
  }
}

if (process.env.NODE_ENV !== 'test') {
  start()
}