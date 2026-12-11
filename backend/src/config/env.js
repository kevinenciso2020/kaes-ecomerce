import { logger } from './logger.js'
import { describeConfig, isEnabled as einvoiceEnabled } from '../services/einvoice/config.js'

// Variables sin las cuales el backend no debe arrancar en producción.
const REQUIRED = [
  'DATABASE_URL',
  'JWT_SECRET',
  'JWT_REFRESH_SECRET',
  'FRONTEND_URL',
  'BACKEND_URL',
  'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
]

// Recomendadas: el backend arranca, pero se avisa en los logs.
const RECOMMENDED = [
  'SENTRY_DSN',
  'SSR_API_KEY',
  'SMTP_FROM_EMAIL',
  'WOMPI_PUBLIC_KEY',
  'WOMPI_INTEGRITY_SECRET',
  'WOMPI_EVENTS_SECRET',
]

// Texto típico de las plantillas (.env.example): un secreto así no es secreto.
const PLACEHOLDER = /(^|[_-])(x{3,}|your|tu|example|ejemplo|changeme|cambia|placeholder)([_-]|$)/i

const isHttps = (value) => /^https:\/\//i.test(String(value ?? '').trim())

/**
 * Reglas de seguridad de producción. Devuelve la lista de problemas (vacía si todo está bien).
 * Nunca incluye valores de secretos en los mensajes.
 */
const productionProblems = () => {
  const problems = []

  for (const key of ['FRONTEND_URL', 'BACKEND_URL']) {
    if (process.env[key] && !isHttps(process.env[key])) problems.push(`${key} debe empezar por https://`)
  }
  const origins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
  if (origins.some((o) => !isHttps(o))) problems.push('ALLOWED_ORIGINS solo puede tener orígenes https://')

  for (const key of ['JWT_SECRET', 'JWT_REFRESH_SECRET', 'SSR_API_KEY']) {
    if (process.env[key] && PLACEHOLDER.test(process.env[key])) problems.push(`${key} tiene texto de ejemplo`)
  }
  if (process.env.SSR_API_KEY && process.env.SSR_API_KEY.length < 32) {
    problems.push('SSR_API_KEY debe tener al menos 32 caracteres')
  }

  if (process.env.DATABASE_URL) {
    let url = null
    try {
      url = new URL(process.env.DATABASE_URL)
    } catch {
      problems.push('DATABASE_URL no es una URL válida')
    }
    if (url) {
      const database = decodeURIComponent(url.pathname.replace(/^\//, ''))
      // Base auxiliar que crea `prisma migrate dev`: casi vacía. Apuntar ahí deja la
      // tienda sin productos ni cuentas (pasó el 2026-12-11 tras rotar la clave de Neon).
      if (database.startsWith('prisma_migrate_shadow')) {
        problems.push('DATABASE_URL apunta a una base auxiliar de Prisma (shadow), no a la base real')
      }
      if (['localhost', '127.0.0.1', '::1'].includes(url.hostname)) {
        problems.push('DATABASE_URL apunta a una base local')
      }
      if (!/sslmode=(require|verify-full|verify-ca)/.test(url.search)) {
        logger.warn('env.database_without_ssl — DATABASE_URL sin sslmode=require')
      }
    }
  }

  if ((process.env.MP_ACCESS_TOKEN || '').startsWith('TEST-')) {
    logger.warn('env.mercadopago_test_token — MP_ACCESS_TOKEN es de prueba: los pagos no serán reales')
  }

  return problems
}

export const validateEnv = () => {
  const missing = REQUIRED.filter((k) => !process.env[k])
  const weakSecrets = ['JWT_SECRET', 'JWT_REFRESH_SECRET'].filter((k) => process.env[k] && process.env[k].length < 32)
  const recommendedMissing = RECOMMENDED.filter((k) => !process.env[k]).filter(
    (k) => !(k === 'WOMPI_EVENTS_SECRET' && process.env.WOMPI_WEBHOOK_SECRET),
  )
  // Correo: basta RESEND_API_KEY o el par SMTP_USER/SMTP_PASS.
  if (!process.env.RESEND_API_KEY && !(process.env.SMTP_USER && process.env.SMTP_PASS)) {
    recommendedMissing.push('RESEND_API_KEY (o SMTP_USER/SMTP_PASS)')
  }

  if (recommendedMissing.length) {
    logger.warn({ missing: recommendedMissing }, 'env.recommended_missing')
  }

  // Facturación electrónica encendida pero mal configurada: se avisa sin bloquear
  // la tienda (las facturas quedan en ERROR y se reintentan al corregir).
  if (einvoiceEnabled()) {
    const einvoice = describeConfig()
    if (einvoice.ok) logger.info({ environment: einvoice.environment, prefix: einvoice.prefix }, 'env.einvoice_enabled')
    else logger.error({ missing: einvoice.missing }, 'env.einvoice_config_invalid')
  }

  if (process.env.NODE_ENV === 'production') {
    if (missing.length || weakSecrets.length) {
      logger.fatal({ missing, weakSecrets }, 'env.invalid — el servidor no arranca')
      throw new Error(
        `Variables de entorno inválidas: faltan [${missing.join(', ')}], secretos débiles [${weakSecrets.join(', ')}]`,
      )
    }
    if (process.env.JWT_SECRET === process.env.JWT_REFRESH_SECRET) {
      throw new Error('JWT_SECRET y JWT_REFRESH_SECRET deben ser distintos')
    }
    const problems = productionProblems()
    if (problems.length) {
      logger.fatal({ problems }, 'env.insecure — el servidor no arranca')
      throw new Error(`Configuración insegura para producción: ${problems.join('; ')}`)
    }
  }
}
