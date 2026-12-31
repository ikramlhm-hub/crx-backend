import { FastifyInstance } from 'fastify'
import { DesignedBy, MadeBy } from '@prisma/client'
import { authController } from './auth.controller'
import { registerSchema, loginSchema, APPLY_COUNTRIES, PASSWORD_RULES } from './auth.schemas'

const applyBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'email', 'password', 'firstName', 'lastName', 'birthDate', 'phone', 'address',
    'postalCode', 'country', 'brandName', 'siret', 'designedBy', 'madeBy', 'hasAttested',
  ],
  properties: {
    email: { type: 'string', format: 'email', maxLength: 254 },
    password: PASSWORD_RULES,
    firstName: { type: 'string', minLength: 1, maxLength: 100 },
    lastName: { type: 'string', minLength: 1, maxLength: 100 },
    birthDate: { type: 'string', format: 'date' }, // YYYY-MM-DD
    phone: { type: 'string', pattern: '^\\+?[0-9 ]{6,20}$' },
    address: { type: 'string', minLength: 1, maxLength: 200 },
    postalCode: { type: 'string', pattern: '^[A-Za-z0-9 -]{3,10}$' },
    country: { type: 'string', enum: [...APPLY_COUNTRIES] },
    brandName: { type: 'string', minLength: 1, maxLength: 100 },
    siret: { type: 'string', pattern: '^[0-9]{14}$' },
    // Valeurs identiques à celles de la base (enums Prisma), sans conversion
    designedBy: { type: 'string', enum: Object.values(DesignedBy) },
    madeBy: { type: 'string', enum: Object.values(MadeBy) },
    hasAttested: { type: 'boolean', const: true },
  },
}

export async function authRoutes(app: FastifyInstance) {

  // Candidature complète d'un créateur : crée le compte + la marque (en attente) et renvoie les tokens
  app.post('/auth/apply', {
    schema: { body: applyBodySchema },
  }, authController.apply)

  // Mot de passe oublié : envoie un lien par email (réponse identique si l'email est inconnu)
  app.post('/auth/forgot-password', {
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['email'],
        properties: { email: { type: 'string', format: 'email', maxLength: 254 } },
      },
    },
  }, authController.forgotPassword)

  // Choisit un nouveau mot de passe avec le jeton reçu par email
  app.post('/auth/reset-password', {
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['token', 'newPassword'],
        properties: {
          token: { type: 'string', minLength: 20, maxLength: 200 },
          newPassword: PASSWORD_RULES,
        },
      },
    },
  }, authController.resetPassword)

  app.post('/auth/register', {
    schema: {
      body: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 8 },
          role: { type: 'string', enum: ['CONSUMER', 'BRAND'] }
        }
      }
    }
  }, authController.register)

  app.post('/auth/login', {
    schema: {
      body: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string' },
          password: { type: 'string' }
        }
      }
    }
  }, authController.login)

  app.post('/auth/logout', authController.logout)
  app.post('/auth/refresh', authController.refresh)
}