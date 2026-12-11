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
  }
}
