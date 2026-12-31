import { z } from 'zod'
import { DesignedBy, MadeBy } from '@prisma/client'

export const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  role: z.enum(['CONSUMER', 'BRAND']).default('CONSUMER')
})

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string()
})

export const APPLY_COUNTRIES = ['FR', 'BE', 'CH', 'LU', 'MC', 'CA'] as const

// Règle de mot de passe (JSON schema Fastify) : 8 caractères minimum dont 1 chiffre
export const PASSWORD_RULES = {
  type: 'string',
  minLength: 8,
  maxLength: 72, // limite de bcrypt
  pattern: '^(?=.*[0-9]).+$',
}

// Candidature créateur (inscription en 4 étapes de l'app). La validation réelle
// est faite par le schéma JSON de la route ; celui-ci sert aux types TypeScript.
export const applySchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).regex(/\d/),
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  birthDate: z.string(), // YYYY-MM-DD
  phone: z.string(),
  address: z.string().min(1),
  postalCode: z.string().min(1),
  country: z.enum(APPLY_COUNTRIES),
  brandName: z.string().min(1),
  siret: z.string().regex(/^\d{14}$/),
  designedBy: z.nativeEnum(DesignedBy),
  madeBy: z.nativeEnum(MadeBy),
  hasAttested: z.literal(true),
})

export type RegisterInput = z.infer<typeof registerSchema>
export type LoginInput = z.infer<typeof loginSchema>
export type ApplyInput = z.infer<typeof applySchema>