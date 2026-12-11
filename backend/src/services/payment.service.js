import crypto from 'node:crypto'
import { prisma } from '../config/prisma.js'
import { logger } from '../config/logger.js'
import { captureError } from '../config/sentry.js'
import { tryDeductStockForItems } from './stock.service.js'
import { consumeCoupon } from './coupon.service.js'
import { sendOrderConfirmation } from './email.service.js'
import { triggerInvoice } from './einvoice/einvoice.service.js'

const log = logger.child({ component: 'payments' })

// Estados normalizados de un pago, independientes del proveedor.
export const PAY = {
  APPROVED: 'APPROVED',
  PENDING: 'PENDING',
  DECLINED: 'DECLINED',
  VOIDED: 'VOIDED', // anulado / reembolsado / contracargo
  ERROR: 'ERROR',
}

export const mapWompiStatus = (status) => {
  switch (status) {
    case 'APPROVED':
      return PAY.APPROVED
    case 'DECLINED':
      return PAY.DECLINED
    case 'VOIDED':
      return PAY.VOIDED
    case 'ERROR':
      return PAY.ERROR
    default:
      return PAY.PENDING
  }
}

export const mapMercadoPagoStatus = (status) => {
  switch (status) {
    case 'approved':
      return PAY.APPROVED
    case 'rejected':
      return PAY.DECLINED
    case 'cancelled':
      return PAY.VOIDED
    case 'refunded':
    case 'charged_back':
      return PAY.VOIDED
    default:
      return PAY.PENDING // pending, in_process, authorized, in_mediation
  }
}

// Addi informa el resultado de la solicitud de crédito en el callback.
export const mapAddiStatus = (status) => {
  switch (String(status || '').toUpperCase()) {
    case 'APPROVED':
      return PAY.APPROVED
    case 'REJECTED':
    case 'DECLINED':
    case 'ABANDONED':
      return PAY.DECLINED
    case 'INTERNAL_ERROR':
      return PAY.ERROR
    default:
      return PAY.PENDING
  }
}

const PAYMENT_ROW_STATUS = {
  [PAY.APPROVED]: 'COMPLETED',
  [PAY.PENDING]: 'PENDING',
  [PAY.DECLINED]: 'FAILED',
  [PAY.ERROR]: 'FAILED',
  [PAY.VOIDED]: 'REFUNDED',
}

// Tolerancia de redondeo al comparar montos (COP no usa centavos en la práctica).
const AMOUNT_TOLERANCE = 1

const sameAmount = (a, b) => Math.abs(Number(a) - Number(b)) <= AMOUNT_TOLERANCE

/**
 * Inserta el evento si no existe. Usa ON CONFLICT DO NOTHING para no abortar
 * la transacción ante duplicados (en PostgreSQL un error dentro de una
 * transacción la invalida completa).
 */
const insertEventOnce = async (tx, { provider, eventKey, orderId, providerPaymentId, status, amount, payload }) => {
  const rows = await tx.$queryRaw`
    INSERT INTO "payment_events" ("id", "provider", "eventKey", "orderId", "providerPaymentId", "status", "amount", "payload")
    VALUES (${crypto.randomUUID()}, ${provider}::"PaymentProvider", ${eventKey}, ${orderId}, ${providerPaymentId},
            ${status}, ${amount}, ${JSON.stringify(payload ?? null)}::jsonb)
    ON CONFLICT ("eventKey") DO NOTHING
    RETURNING "id"
  `
  return rows[0]?.id ?? null
}

const upsertPaymentRow = async (tx, { order, provider, providerPaymentId, status, amount, currency, fees }) => {
  const existing = await tx.payment.findUnique({ where: { orderId: order.id } })
  const rowStatus = PAYMENT_ROW_STATUS[status]

  // Un pago ya COMPLETED sólo puede pasar a REFUNDED (anulación/reembolso).
  // Notificaciones tardías de "pending"/"rejected" no lo degradan.
  if (existing?.status === 'COMPLETED' && rowStatus !== 'REFUNDED') {
    if (existing.providerPaymentId === providerPaymentId || status !== PAY.APPROVED) return existing
  }

  const data = {
    provider,
    providerPaymentId,
    status: rowStatus,
    amount: amount ?? Number(order.total),
    currency: currency || 'COP',
  }
  // Comisión y retenciones de la pasarela (solo si las informó).
  for (const key of ['providerFee', 'taxWithheld', 'netReceived']) {
    if (fees?.[key] !== null && fees?.[key] !== undefined) data[key] = fees[key]
  }
  return existing
    ? tx.payment.update({ where: { orderId: order.id }, data })
    : tx.payment.create({ data: { orderId: order.id, ...data } })
}

const flagForReview = async (tx, order, note) => {
  await tx.order.update({
    where: { id: order.id },
    data: { needsReview: true, reviewNote: note },
  })
}

/**
 * Procesa una actualización de pago de cualquier proveedor. Es IDEMPOTENTE:
 * el mismo (proveedor, id de pago, estado) se procesa una sola vez gracias al
 * índice único de payment_events.eventKey.
 *
 * Todo ocurre en una transacción con la orden bloqueada (SELECT … FOR UPDATE):
 * confirmar la orden, descontar stock, consumir el cupón, registrar el pago y
 * vaciar el carrito son una sola unidad atómica.
 *
 * Devuelve { outcome, duplicate, orderId, orderStatus }.
 */
export const processPaymentUpdate = async ({
  provider, // 'WOMPI' | 'MERCADOPAGO' | 'ADDI' | 'BANK_TRANSFER'
  orderId,
  providerPaymentId,
  status, // PAY.*
  amount, // monto pagado en COP
  currency = 'COP',
  payload,
  fees, // { providerFee, taxWithheld, netReceived } si la pasarela los informa
  source = 'webhook', // 'webhook' | 'verify' | 'transfer_proof' | 'admin'
}) => {
  const eventKey = `${provider}:${providerPaymentId}:${status}`
  const ctx = { provider, orderId, providerPaymentId, status, amount, source }

  const result = await prisma.$transaction(
    async (tx) => {
      const eventId = await insertEventOnce(tx, {
        provider,
        eventKey,
        orderId,
        providerPaymentId: String(providerPaymentId),
        status,
        amount: amount ?? null,
        payload,
      })
      if (!eventId) return { outcome: 'DUPLICATE', duplicate: true }

      const locked = orderId ? await tx.$queryRaw`SELECT "id" FROM "orders" WHERE "id" = ${orderId} FOR UPDATE` : []
      if (locked.length === 0) {
        await tx.paymentEvent.update({ where: { id: eventId }, data: { outcome: 'ORDER_NOT_FOUND' } })
        return { outcome: 'ORDER_NOT_FOUND' }
      }

      const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: true } })
      let outcome
      let newlyConfirmed = false
      let reviewNote = null

      if (status === PAY.APPROVED) {
        if (order.stockDeducted) {
          const current = await tx.payment.findUnique({ where: { orderId } })
          if (current && current.providerPaymentId && current.providerPaymentId !== String(providerPaymentId)) {
            reviewNote = `Pago duplicado: la orden ya estaba pagada (${current.provider} ${current.providerPaymentId}) y llegó otro pago aprobado (${provider} ${providerPaymentId}). Reembolsar uno.`
            await flagForReview(tx, order, reviewNote)
            outcome = 'DUPLICATE_PAYMENT'
          } else {
            outcome = 'ALREADY_PAID'
          }
        } else if (amount != null && !sameAmount(amount, order.total)) {
          reviewNote = `Monto pagado (${amount}) distinto al total de la orden (${order.total}). No se confirmó.`
          await flagForReview(tx, order, reviewNote)
          await upsertPaymentRow(tx, {
            order,
            provider,
            providerPaymentId: String(providerPaymentId),
            status,
            amount,
            currency,
            fees,
          })
          outcome = 'AMOUNT_MISMATCH'
        } else {
          const stock = await tryDeductStockForItems(tx, order.items)
          await upsertPaymentRow(tx, {
            order,
            provider,
            providerPaymentId: String(providerPaymentId),
            status,
            amount,
            currency,
            fees,
          })

          if (!stock.ok) {
            reviewNote = 'Pago aprobado pero sin stock suficiente. Contactar al cliente y reembolsar o reponer.'
            await flagForReview(tx, order, reviewNote)
            outcome = 'OUT_OF_STOCK'
          } else {
            const wasCancelled = order.status === 'CANCELLED'
            if (wasCancelled) {
              reviewNote =
                'Pago recibido sobre una orden cancelada/expirada. Se confirmó porque había stock; verificar.'
            }
            await tx.order.update({
              where: { id: orderId },
              data: {
                status: 'CONFIRMED',
                paidAt: new Date(),
                stockDeducted: true,
                paymentProvider: provider,
                ...(wasCancelled ? { needsReview: true, reviewNote } : {}),
              },
            })
            await tx.orderStatusLog.create({
              data: {
                orderId,
                fromStatus: order.status,
                toStatus: 'CONFIRMED',
                note: `Pago aprobado (${provider} ${providerPaymentId}) vía ${source}`,
              },
            })
            if (order.couponCode) await consumeCoupon(tx, order.couponCode)
            // Un invitado no tiene carrito en la BD (vive en su navegador).
            if (order.userId) await tx.cartItem.deleteMany({ where: { userId: order.userId } })
            newlyConfirmed = true
            outcome = 'CONFIRMED'
          }
        }
      } else if (status === PAY.VOIDED && order.stockDeducted) {
        reviewNote = `El pago ${providerPaymentId} fue anulado/reembolsado después de aprobado. Revisar si se debe cancelar el envío.`
        await flagForReview(tx, order, reviewNote)
        await upsertPaymentRow(tx, {
          order,
          provider,
          providerPaymentId: String(providerPaymentId),
          status,
          amount,
          currency,
          fees,
        })
        outcome = 'VOIDED_AFTER_PAYMENT'
      } else if (order.stockDeducted) {
        // Rechazos o "pending" de otro intento sobre una orden ya pagada: se ignoran.
        outcome = 'IGNORED_ORDER_PAID'
      } else {
        // Pendiente o rechazado: la orden sigue PENDING para que el cliente
        // pueda reintentar. El job de expiración la cancela si nadie paga.
        await upsertPaymentRow(tx, {
          order,
          provider,
          providerPaymentId: String(providerPaymentId),
          status,
          amount,
          currency,
          fees,
        })
        if (!order.paymentProvider || order.paymentProvider !== provider) {
          await tx.order.update({ where: { id: orderId }, data: { paymentProvider: provider } })
        }
        outcome = status === PAY.PENDING ? 'PENDING' : 'DECLINED'
      }

      await tx.paymentEvent.update({ where: { id: eventId }, data: { outcome } })
      const fresh = await tx.order.findUnique({ where: { id: orderId }, select: { status: true } })
      return { outcome, newlyConfirmed, reviewNote, orderStatus: fresh.status }
    },
    { timeout: 20_000, maxWait: 10_000 },
  )

  if (result.duplicate) {
    log.info(ctx, 'payment.event_duplicate')
    return { ...result, orderId }
  }

  log.info({ ...ctx, outcome: result.outcome, orderStatus: result.orderStatus }, 'payment.processed')

  if (result.reviewNote) {
    log.error({ ...ctx, outcome: result.outcome, reviewNote: result.reviewNote }, 'payment.needs_review')
    captureError(new Error(`Pago requiere revisión: ${result.outcome}`), { ...ctx, reviewNote: result.reviewNote })
  }

  if (result.newlyConfirmed) {
    sendOrderConfirmation(orderId).catch((err) => log.error({ err, orderId }, 'payment.confirmation_email_failed'))
    // Factura electrónica (no hace nada si EINVOICE_ENABLED no es true).
    triggerInvoice(orderId)
  }

  return { ...result, duplicate: false, orderId }
}

/**
 * Cancela órdenes PENDING sin pago después de ORDER_EXPIRY_MINUTES (default 120).
 * El stock no se reservó, así que no hay nada que devolver. Si luego llega un
 * pago aprobado, processPaymentUpdate la reactiva (si hay stock) y la marca
 * para revisión.
 */
export const expireStaleOrders = async ({ now = new Date() } = {}) => {
  const minutes = Number.parseInt(process.env.ORDER_EXPIRY_MINUTES || '120', 10)
  const cutoff = new Date(now.getTime() - minutes * 60 * 1000)

  const stale = await prisma.order.findMany({
    where: {
      status: 'PENDING',
      stockDeducted: false,
      needsReview: false,
      createdAt: { lt: cutoff },
      AND: [
        { OR: [{ payment: { is: null } }, { payment: { status: { in: ['FAILED', 'PENDING'] } } }] },
        // Transferencia con comprobante rechazado: el cliente tiene el mismo
        // plazo, contado desde el rechazo, para subir uno nuevo.
        { OR: [{ transferReviewedAt: null }, { transferReviewedAt: { lt: cutoff } }] },
      ],
    },
    select: { id: true, payment: { select: { status: true } } },
    take: 200,
  })

  // Un pago PENDING (p. ej. PSE/efectivo en proceso) tiene más margen: 3 días.
  const pendingCutoff = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000)
  const ids = []
  for (const o of stale) {
    if (o.payment?.status === 'PENDING') {
      const full = await prisma.order.findUnique({ where: { id: o.id }, select: { createdAt: true } })
      if (full.createdAt >= pendingCutoff) continue
    }
    ids.push(o.id)
  }
  if (ids.length === 0) return 0

  const { count } = await prisma.order.updateMany({
    where: { id: { in: ids }, status: 'PENDING', stockDeducted: false },
    data: { status: 'CANCELLED' },
  })
  await prisma.orderStatusLog.createMany({
    data: ids.map((orderId) => ({
      orderId,
      fromStatus: 'PENDING',
      toStatus: 'CANCELLED',
      note: `Expirada sin pago tras ${minutes} min`,
    })),
  })
  log.info({ count }, 'orders.expired')
  return count
}

/**
 * Borra los pedidos ABANDONADOS: los que el sistema canceló por no pagarse
 * ("Expirada sin pago…") y llevan más de ABANDONED_ORDER_RETENTION_DAYS (30)
 * cancelados. Ahorra filas en la BD (sobre todo con compras de invitado).
 *
 * Nunca toca pedidos con dinero o trazabilidad: pago aprobado/reembolsado,
 * stock descontado, en revisión, con comprobante de transferencia o con
 * documentos electrónicos DIAN. Los ítems y el historial de estados se borran
 * en cascada; el pago FAILED/PENDING (sin cobro) se borra antes por su FK.
 * Devuelve cuántos pedidos se borraron.
 */
export const purgeAbandonedOrders = async ({ now = new Date() } = {}) => {
  const days = Number.parseInt(process.env.ABANDONED_ORDER_RETENTION_DAYS || '30', 10)
  if (!Number.isFinite(days) || days <= 0) return 0 // 0 = desactivado
  const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000)

  const abandoned = {
    status: 'CANCELLED',
    stockDeducted: false,
    needsReview: false,
    paidAt: null,
    paymentProofPublicId: null,
    updatedAt: { lt: cutoff },
    electronicDocuments: { none: {} },
    statusLogs: { some: { note: { startsWith: 'Expirada sin pago' } } },
    OR: [{ payment: { is: null } }, { payment: { status: { in: ['FAILED', 'PENDING'] } } }],
  }

  const rows = await prisma.order.findMany({ where: abandoned, select: { id: true }, take: 200 })
  if (rows.length === 0) return 0
  const ids = rows.map((r) => r.id)

  const [, { count }] = await prisma.$transaction([
    prisma.payment.deleteMany({ where: { orderId: { in: ids }, status: { in: ['FAILED', 'PENDING'] } } }),
    // Se repite el filtro: si una orden se reactivó entre la consulta y el borrado, no se toca.
    prisma.order.deleteMany({ where: { ...abandoned, id: { in: ids } } }),
  ])
  log.info({ count, days }, 'orders.abandoned_purged')
  return count
}
