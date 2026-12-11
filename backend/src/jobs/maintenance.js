import { prisma } from '../config/prisma.js'
import { logger } from '../config/logger.js'
import { captureError } from '../config/sentry.js'
import { checkTaxRate } from '../services/tax-check.service.js'
import { expireStaleOrders, purgeAbandonedOrders } from '../services/payment.service.js'
import { processPending as processPendingEinvoices } from '../services/einvoice/einvoice.service.js'
import { syncActiveShipments } from '../services/shipping.service.js'
import { backfillDivipolaCodes } from '../services/address.service.js'

const log = logger.child({ component: 'maintenance' })

const INTERVAL_MS = 10 * 60 * 1000 // cada 10 minutos

export const runMaintenance = async () => {
  try {
    const expired = await expireStaleOrders()
    const now = new Date()
    const [refresh, verification, reset] = await Promise.all([
      prisma.refreshToken.deleteMany({ where: { expiresAt: { lt: now } } }),
      prisma.emailVerificationToken.deleteMany({ where: { expiresAt: { lt: now } } }),
      prisma.passwordResetToken.deleteMany({ where: { expiresAt: { lt: now } } }),
    ])
    log.info(
      {
        expiredOrders: expired,
        purgedRefreshTokens: refresh.count,
        purgedVerificationTokens: verification.count,
        purgedResetTokens: reset.count,
      },
      'maintenance.done',
    )
  } catch (err) {
    log.error({ err }, 'maintenance.failed')
    captureError(err, { job: 'maintenance' })
  }

  // Pedidos abandonados (cancelados por no pagarse hace 30+ días): paso aparte
  // para que un fallo aquí no frene el resto del mantenimiento.
  try {
    const purged = await purgeAbandonedOrders()
    if (purged) log.info({ purgedOrders: purged }, 'maintenance.abandoned_purged')
  } catch (err) {
    log.error({ err }, 'maintenance.abandoned_purge_failed')
    captureError(err, { job: 'maintenance', step: 'purge-abandoned-orders' })
  }

  // Paso independiente: un fallo de las purgas no debe impedir la revisión del IVA.
  try {
    await checkTaxRate() // se auto-limita a 1 vez cada 23 h y no lanza
  } catch (err) {
    log.error({ err }, 'maintenance.tax_check_failed')
    captureError(err, { job: 'maintenance', step: 'tax-check' })
  }

  // Facturación electrónica: reintentos, consultas de estado y correos pendientes.
  try {
    const result = await processPendingEinvoices()
    if (result.processed || result.delivered) log.info(result, 'maintenance.einvoice_done')
  } catch (err) {
    log.error({ err }, 'maintenance.einvoice_failed')
    captureError(err, { job: 'maintenance', step: 'einvoice' })
  }

  // Rastreo de Envia.com (sin efecto si no está configurado): respaldo por si un
  // webhook no llegó. Cada envío se consulta como mucho cada 2 horas.
  try {
    const result = await syncActiveShipments()
    if (result.checked) log.info(result, 'maintenance.shipping_sync_done')
  } catch (err) {
    log.error({ err }, 'maintenance.shipping_sync_failed')
    captureError(err, { job: 'maintenance', step: 'shipping-sync' })
  }

  // Códigos DANE de direcciones antiguas (se agota solo: luego no hace nada).
  try {
    const result = await backfillDivipolaCodes()
    if (result.checked) log.info(result, 'maintenance.divipola_backfill_done')
  } catch (err) {
    log.error({ err }, 'maintenance.divipola_backfill_failed')
    captureError(err, { job: 'maintenance', step: 'divipola-backfill' })
  }
}

export const startMaintenanceJobs = () => {
  // Primera corrida 1 min después de arrancar (no compite con el boot).
  const first = setTimeout(runMaintenance, 60 * 1000)
  const timer = setInterval(runMaintenance, INTERVAL_MS)
  first.unref()
  timer.unref()
  return () => {
    clearTimeout(first)
    clearInterval(timer)
  }
}
