import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { validateEnv } from '../../src/config/env.js'

const KEYS = [
  'NODE_ENV',
  'DATABASE_URL',
  'JWT_SECRET',
  'JWT_REFRESH_SECRET',
  'FRONTEND_URL',
  'BACKEND_URL',
  'ALLOWED_ORIGINS',
  'SSR_API_KEY',
  'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
]

// Configuración de producción válida (valores inventados).
const GOOD = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://u:p@ep-algo.neon.tech/neondb?sslmode=require',
  JWT_SECRET: 'k'.repeat(40),
  JWT_REFRESH_SECRET: 'r'.repeat(40),
  FRONTEND_URL: 'https://tienda.co',
  BACKEND_URL: 'https://api.tienda.co',
  ALLOWED_ORIGINS: 'https://www.tienda.co',
  SSR_API_KEY: 's'.repeat(40),
  CLOUDINARY_CLOUD_NAME: 'nube',
  CLOUDINARY_API_KEY: '123',
  CLOUDINARY_API_SECRET: 'abc',
}

let saved
beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]))
  Object.assign(process.env, GOOD)
})
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
})

describe('validateEnv en producción: se niega a arrancar con configuración insegura', () => {
  it('acepta una configuración correcta', () => {
    expect(() => validateEnv()).not.toThrow()
  })

  it.each([
    ['FRONTEND_URL', 'http://tienda.co'],
    ['BACKEND_URL', 'http://api.tienda.co'],
    ['ALLOWED_ORIGINS', 'https://www.tienda.co,http://otro.co'],
  ])('%s sin https', (key, value) => {
    process.env[key] = value
    expect(() => validateEnv()).toThrow(/https/)
  })

  it.each(['JWT_SECRET', 'JWT_REFRESH_SECRET', 'SSR_API_KEY'])('%s con texto de ejemplo', (key) => {
    process.env[key] = 'cambia-esto-your-secret-key-de-al-menos-32-caracteres'
    expect(() => validateEnv()).toThrow(/ejemplo/)
  })

  it('SSR_API_KEY corta', () => {
    process.env.SSR_API_KEY = 'corta'
    expect(() => validateEnv()).toThrow(/SSR_API_KEY/)
  })

  it('base de datos auxiliar de Prisma (shadow) — el incidente del 2026-12-11', () => {
    process.env.DATABASE_URL = 'postgresql://u:p@ep-algo.neon.tech/prisma_migrate_shadow_db_694c7a28?sslmode=require'
    expect(() => validateEnv()).toThrow(/shadow/)
  })

  it('base de datos local', () => {
    process.env.DATABASE_URL = 'postgresql://u:p@localhost:5432/neondb'
    expect(() => validateEnv()).toThrow(/local/)
  })

  it('fuera de producción no bloquea', () => {
    process.env.NODE_ENV = 'development'
    process.env.FRONTEND_URL = 'http://localhost:4321'
    process.env.DATABASE_URL = 'postgresql://u@localhost:5432/kaes'
    expect(() => validateEnv()).not.toThrow()
  })
})
