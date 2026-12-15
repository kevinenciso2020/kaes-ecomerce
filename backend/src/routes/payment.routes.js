import express from 'express'
import { Preference, Payment } from 'mercadopago'

import { getMpClient, isMercadoPagoConfigured, verifyMpSignature, mpFees } from '../config/mercadopago.js'
import * as wompi from '../config/wompi.js'
import * as addi from '../config/addi.js'
import { isTransferConfigured } from '../config/bank-transfer.js'
import { isEnabled as isEinvoiceEnabled } from '../services/einvoice/config.js'
import { prisma } from '../config/prisma.js'
import { captureError } from '../config/sentry.js'
import { isAuthOrGuest } from '../middleware/auth.middleware.js'
import { requireVerifiedEmailUnlessGuest } from '../middleware/requireVerifiedEmail.middleware.js'
import { paymentInitLimiter } from '../middleware/rateLimit.middleware.js'
import { proofUpload, cleanupTempFiles } from '../middleware/upload.middleware.js'
import {
  processPaymentUpdate,
  mapMercadoPagoStatus,
  mapWompiStatus,
  mapAddiStatus,
  PAY,
} from '../services/payment.service.js'
import * as BankTransfer from '../services/bank-transfer.service.js'
import { canAccessOrder, withGuestCustomer } from '../services/guest.service.js'
import { withDeclineReason } from '../services/payment-decline.service.js'

const router = express.Router()

const httpError = (status, message, code) => Object.assign(new Error(message), { status, code })

// Tiempo que el cliente tiene para completar el pago en la pasarela.
const CHECKOUT_TTL_MINUTES = 60

/** Carga una orden del usuario lista para pagar o lanza el error adecuado. */
const loadPayableOrder = async (orderId, actor) => {
  if (!orderId || typeof orderId !== 'string') throw httpError(400, 'orderId requerido')

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      user: { select: { email: true, name: true } },
      items: true,
      shippingAddress: true,
      payment: { select: { status: true } },
    },
  })
  if (!canAccessOrder(order, actor)) {
    throw httpError(404, 'Orden no encontrada')
  }
  if (order.stockDeducted || order.status === 'CONFIRMED') {
    throw httpError(409, 'Esta orden ya está pagada', 'ORDER_ALREADY_PAID')
  }
  // Un pago aprobado que no pudo confirmar la orden (sin stock, monto distinto)
  // la deja PENDING + needsReview: cobrarla otra vez sería un doble cobro.
  if (order.needsReview || ['COMPLETED', 'REFUNDED'].includes(order.payment?.status)) {
    throw httpError(
      409,
      'Esta orden tiene un pago en revisión. Te contactaremos; no es necesario pagar de nuevo.',
      'ORDER_IN_REVIEW',
    )
  }
  if (order.status !== 'PENDING') {
    throw httpError(409, 'Esta orden ya no se puede pagar. Crea un pedido nuevo desde tu carrito.', 'ORDER_NOT_PAYABLE')
  }

  // Revalidar stock antes de mandar al cliente a pagar (informativo: el stock
  // se descuenta atómicamente cuando el pago se aprueba).
  for (const item of order.items) {
    const source = item.variantId
      ? await prisma.productVariant.findUnique({ where: { id: item.variantId }, select: { stock: true } })
      : await prisma.product.findUnique({ where: { id: item.productId }, select: { stock: true } })
    if (!source || source.stock < item.quantity) {
      throw httpError(409, 'Uno de los productos de tu pedido se agotó. Revisa tu carrito.', 'INSUFFICIENT_STOCK')
    }
  }
  return withGuestCustomer(order)
}

const frontendUrl = () => (process.env.FRONTEND_URL || '').replace(/\/$/, '')
const backendUrl = () => (process.env.BACKEND_URL || '').replace(/\/$/, '')

// ─────────────────────────────────────────
// POST /api/v1/payments/wompi/checkout
// Devuelve la URL del Web Checkout de Wompi para una orden PENDING.
// ─────────────────────────────────────────
const startWompi = async (order, req) => {
  if (!wompi.isWompiConfigured()) throw httpError(503, 'Pagos con Wompi no disponibles en este momento')

  const amountInCents = Math.round(Number(order.total) * 100)
  const reference = wompi.buildReference(order.id)
  const expirationTime = new Date(Date.now() + CHECKOUT_TTL_MINUTES * 60 * 1000).toISOString()

  const checkoutUrl = wompi.buildCheckoutUrl({
    reference,
    amountInCents,
    currency: 'COP',
    redirectUrl: `${frontendUrl()}/checkout/resultado?orderId=${order.id}&provider=wompi`,
    customerEmail: order.user.email,
    customerName: order.shippingAddress?.fullName || order.user.name,
    customerPhone: order.shippingAddress?.phone || undefined,
    expirationTime,
  })

  await prisma.order.update({
    where: { id: order.id },
    data: { paymentProvider: 'WOMPI', mpPreferenceId: reference },
  })

  req.log?.info({ orderId: order.id, reference, amountInCents }, 'payment.wompi.checkout_created')
  return { checkoutUrl, reference }
}
const wompiCheckout = async (req, res, next) => {
  try {
    if (!wompi.isWompiConfigured()) throw httpError(503, 'Pagos con Wompi no disponibles en este momento')
    const order = await loadPayableOrder(req.body?.orderId, req)
    return res.json(await startWompi(order, req))
  } catch (err) {
    next(err)
  }
}
router.post('/wompi/checkout', isAuthOrGuest, requireVerifiedEmailUnlessGuest, paymentInitLimiter, wompiCheckout)
// Alias de compatibilidad con el frontend anterior.
router.post('/wompi/create-checkout', isAuthOrGuest, requireVerifiedEmailUnlessGuest, paymentInitLimiter, wompiCheckout)

// ─────────────────────────────────────────
// POST /api/v1/payments/wompi/webhook
// Evento firmado de Wompi (transaction.updated).
// ─────────────────────────────────────────
router.post('/wompi/webhook', async (req, res) => {
  let event
  try {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : JSON.stringify(req.body ?? {})
    event = JSON.parse(raw)
  } catch {
    return res.status(400).json({ error: 'JSON inválido' })
  }

  // Wompi apagado (o con llaves de ejemplo): no se procesa nada. Se responde
  // 200 para que Wompi no reintente.
  if (!wompi.isWompiConfigured()) {
    req.log?.warn({ provider: 'wompi' }, 'payment.webhook.provider_disabled')
    return res.sendStatus(200)
  }

  const check = wompi.verifyEventChecksum(event, req.headers['x-event-checksum'])
  if (!check.valid) {
    req.log?.warn({ provider: 'wompi', reason: check.reason }, 'payment.webhook.signature_invalid')
    return res.status(401).json({ error: 'Firma inválida' })
  }

  if (event.event !== 'transaction.updated') return res.sendStatus(200)

  const eventTx = event.data?.transaction
  const orderId = wompi.orderIdFromReference(eventTx?.reference)
  if (!eventTx?.id || !orderId) {
    req.log?.warn({ provider: 'wompi', reference: eventTx?.reference }, 'payment.webhook.unknown_reference')
    return res.sendStatus(200)
  }

  try {
    // El evento solo avisa: el estado y el monto reales se consultan a la API
    // de Wompi (igual que con MercadoPago). Así un evento falso, aunque traiga
    // una firma válida, no puede confirmar un pedido sin pago.
    const tx = await wompi.getTransaction(String(eventTx.id))
    if (!tx?.id || wompi.orderIdFromReference(tx.reference) !== orderId) {
      req.log?.warn({ provider: 'wompi', orderId, transactionId: eventTx.id }, 'payment.webhook.transaction_mismatch')
      return res.sendStatus(200)
    }

    const result = await processPaymentUpdate({
      provider: 'WOMPI',
      orderId,
      providerPaymentId: tx.id,
      status: mapWompiStatus(tx.status),
      amount: Number(tx.amount_in_cents) / 100,
      currency: tx.currency,
      payload: event,
      source: 'webhook',
    })
    req.log?.info(
      { provider: 'wompi', orderId, transactionId: tx.id, wompiStatus: tx.status, outcome: result.outcome },
      'payment.webhook.processed',
    )
    return res.sendStatus(200)
  } catch (err) {
    // 500 → Wompi reintenta. Es seguro porque el procesamiento es idempotente.
    req.log?.error({ err, provider: 'wompi', orderId, transactionId: eventTx.id }, 'payment.webhook.processing_failed')
    captureError(err, { provider: 'wompi', orderId, transactionId: eventTx.id })
    return res.status(500).json({ error: 'Error procesando el evento' })
  }
})

// ─────────────────────────────────────────
// POST /api/v1/payments/create-preference   (MercadoPago)
// ─────────────────────────────────────────
const startMercadoPago = async (order, req) => {
  if (!isMercadoPagoConfigured()) throw httpError(503, 'Pagos con MercadoPago no disponibles en este momento')

  const shortId = order.id.slice(-8).toUpperCase()

  // Un solo ítem por el TOTAL de la orden: así el monto cobrado incluye
  // exactamente descuentos, cupón y envío calculados por el servidor.
  const preference = await new Preference(getMpClient()).create({
    body: {
      items: [
        {
          id: order.id,
          title: `Pedido KAES #${shortId}`,
          description: `${order.items.length} producto(s)`,
          quantity: 1,
          // MercadoPago no acepta decimales en COP. Las órdenes nuevas ya vienen en
          // pesos enteros; esto cubre las anteriores (diferencia ≤ $0,5, dentro de
          // la tolerancia de monto de processPaymentUpdate).
          unit_price: Math.round(Number(order.total)),
          currency_id: 'COP',
        },
      ],
      payer: { email: order.user.email, name: order.shippingAddress?.fullName || order.user.name },
      back_urls: {
        success: `${frontendUrl()}/checkout/resultado?orderId=${order.id}&provider=mercadopago`,
        failure: `${frontendUrl()}/checkout/resultado?orderId=${order.id}&provider=mercadopago`,
        pending: `${frontendUrl()}/checkout/resultado?orderId=${order.id}&provider=mercadopago`,
      },
      auto_return: 'approved',
      external_reference: order.id,
      notification_url: `${backendUrl()}/api/v1/payments/webhook`,
      statement_descriptor: 'KAES STORE',
      expires: true,
      expiration_date_to: new Date(Date.now() + CHECKOUT_TTL_MINUTES * 60 * 1000).toISOString(),
    },
  })

  await prisma.order.update({
    where: { id: order.id },
    data: { mpPreferenceId: preference.id, paymentProvider: 'MERCADOPAGO' },
  })

  req.log?.info({ orderId: order.id, preferenceId: preference.id }, 'payment.mp.preference_created')
  // init_point sirve tanto para credenciales de prueba como productivas.
  return { preferenceId: preference.id, checkoutUrl: preference.init_point, initPoint: preference.init_point }
}
router.post(
  '/create-preference',
  isAuthOrGuest,
  requireVerifiedEmailUnlessGuest,
  paymentInitLimiter,
  async (req, res, next) => {
    try {
      if (!isMercadoPagoConfigured()) throw httpError(503, 'Pagos con MercadoPago no disponibles en este momento')
      const order = await loadPayableOrder(req.body?.orderId, req)
      return res.json(await startMercadoPago(order, req))
    } catch (err) {
      next(err)
    }
  },
)

// ─────────────────────────────────────────
// POST /api/v1/payments/webhook   (MercadoPago)
// ─────────────────────────────────────────
router.post('/webhook', async (req, res) => {
  let body = {}
  try {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : ''
    body = raw ? JSON.parse(raw) : {}
  } catch {
    body = {}
  }

  const topic = req.query.type || req.query.topic || body.type || body.topic
  const dataId = req.query['data.id'] || body?.data?.id || (req.query.topic ? req.query.id : undefined)

  // MercadoPago manda dos formatos a la misma URL:
  //  - Webhook (?data.id=…&type=…): la firma x-signature se calcula sobre
  //    data.id y se verifica; si no coincide → 401.
  //  - IPN antiguo (?topic=…&id=…): también puede traer x-signature, pero MP
  //    no la calcula con data.id, así que no se puede verificar (antes se
  //    rechazaban con 401 y MP los reintentaba). Se aceptan sin verificar.
  // En ambos casos el estado real se consulta a la API de MP con nuestro
  // access token: el contenido de la notificación nunca es fuente de verdad.
  const isWebhookFormat = req.query['data.id'] !== undefined
  if (isWebhookFormat && req.headers['x-signature']) {
    const check = verifyMpSignature({
      xSignature: req.headers['x-signature'],
      xRequestId: req.headers['x-request-id'],
      dataId,
    })
    if (!check.valid) {
      req.log?.warn(
        { provider: 'mercadopago', reason: check.reason, topic, dataId },
        'payment.webhook.signature_invalid',
      )
      return res.status(401).json({ error: 'Firma inválida' })
    }
  } else {
    req.log?.info(
      { provider: 'mercadopago', topic, format: isWebhookFormat ? 'webhook' : 'ipn' },
      'payment.webhook.unsigned_notification',
    )
  }

  if (topic !== 'payment' || !dataId) return res.sendStatus(200)
  if (!isMercadoPagoConfigured()) return res.sendStatus(200)

  try {
    const payment = await new Payment(getMpClient()).get({ id: String(dataId) })
    const orderId = payment.external_reference
    if (!orderId) return res.sendStatus(200)

    const result = await processPaymentUpdate({
      provider: 'MERCADOPAGO',
      orderId,
      providerPaymentId: String(payment.id),
      status: mapMercadoPagoStatus(payment.status),
      amount: Number(payment.transaction_amount),
      currency: payment.currency_id,
      payload: {
        id: payment.id,
        status: payment.status,
        status_detail: payment.status_detail,
        transaction_amount: payment.transaction_amount,
        external_reference: payment.external_reference,
        payment_method_id: payment.payment_method_id,
      },
      fees: mpFees(payment),
      source: 'webhook',
    })
    req.log?.info(
      { provider: 'mercadopago', orderId, paymentId: payment.id, mpStatus: payment.status, outcome: result.outcome },
      'payment.webhook.processed',
    )
    return res.sendStatus(200)
  } catch (err) {
    req.log?.error({ err, provider: 'mercadopago', dataId }, 'payment.webhook.processing_failed')
    captureError(err, { provider: 'mercadopago', dataId })
    return res.status(500).json({ error: 'Error procesando la notificación' })
  }
})

// ─────────────────────────────────────────
// POST /api/v1/payments/addi/checkout
// Crea la solicitud de crédito en Addi y devuelve la URL a la que se redirige.
// ─────────────────────────────────────────
const startAddi = async (order, req) => {
  if (!addi.isAddiConfigured()) throw httpError(503, 'Pagos con Addi no disponibles en este momento')

  const limits = await addi.getAmountLimits(order.total)
  if (limits && (Number(order.total) < limits.min || Number(order.total) > limits.max)) {
    throw httpError(
      409,
      `Addi financia compras entre $${Math.round(limits.min).toLocaleString('es-CO')} y $${Math.round(limits.max).toLocaleString('es-CO')}. Elige otro medio de pago.`,
      'ADDI_AMOUNT_OUT_OF_RANGE',
    )
  }

  const checkoutUrl = await addi.createApplication({
    order,
    callbackUrl: `${backendUrl()}/api/v1/payments/addi/callback`,
    redirectionUrl: `${frontendUrl()}/checkout/resultado?orderId=${order.id}&provider=addi`,
    logoUrl: process.env.ADDI_LOGO_URL || undefined,
  })

  await prisma.order.update({ where: { id: order.id }, data: { paymentProvider: 'ADDI' } })

  req.log?.info({ orderId: order.id }, 'payment.addi.application_created')
  return { checkoutUrl }
}
router.post(
  '/addi/checkout',
  isAuthOrGuest,
  requireVerifiedEmailUnlessGuest,
  paymentInitLimiter,
  async (req, res, next) => {
    try {
      if (!addi.isAddiConfigured()) throw httpError(503, 'Pagos con Addi no disponibles en este momento')
      const order = await loadPayableOrder(req.body?.orderId, req)
      return res.json(await startAddi(order, req))
    } catch (err) {
      next(err)
    }
  },
)

// ─────────────────────────────────────────
// POST /api/v1/payments/addi/callback
// Addi informa el resultado del crédito. Protegido con Basic auth
// (ADDI_CALLBACK_USER / ADDI_CALLBACK_PASSWORD). El monto aprobado se compara
// con el total de la orden dentro de processPaymentUpdate.
// ─────────────────────────────────────────
router.post('/addi/callback', async (req, res) => {
  const check = addi.verifyCallbackAuth(req.headers.authorization)
  if (!check.valid) {
    req.log?.warn({ provider: 'addi', reason: check.reason }, 'payment.webhook.signature_invalid')
    return res.status(401).json({ error: 'No autorizado' })
  }

  // Addi apagado (falta alguna credencial): no se procesa nada.
  if (!addi.isAddiConfigured()) {
    req.log?.warn({ provider: 'addi' }, 'payment.webhook.provider_disabled')
    return res.sendStatus(200)
  }

  const body = req.body || {}
  const orderId = typeof body.orderId === 'string' ? body.orderId : null
  const applicationId = body.applicationId != null ? String(body.applicationId) : null
  if (!orderId || !applicationId) {
    req.log?.warn({ provider: 'addi', orderId, applicationId }, 'payment.webhook.unknown_reference')
    return res.status(400).json({ error: 'orderId y applicationId son requeridos' })
  }

  try {
    const status = mapAddiStatus(body.status)
    const approvedAmount = Number(body.approvedAmount)
    // Addi no tiene API para consultar la solicitud: una aprobación sin monto
    // no se puede comparar con el total del pedido, así que no se confirma.
    if (status === PAY.APPROVED && !(Number.isFinite(approvedAmount) && approvedAmount > 0)) {
      req.log?.warn({ provider: 'addi', orderId, applicationId }, 'payment.webhook.amount_missing')
      return res.status(400).json({ error: 'approvedAmount es requerido para una aprobación' })
    }
    const result = await processPaymentUpdate({
      provider: 'ADDI',
      orderId,
      providerPaymentId: applicationId,
      status,
      amount: Number.isFinite(approvedAmount) && approvedAmount > 0 ? approvedAmount : undefined,
      currency: body.currency || 'COP',
      payload: body,
      source: 'webhook',
    })
    req.log?.info(
      { provider: 'addi', orderId, applicationId, addiStatus: body.status, outcome: result.outcome },
      'payment.webhook.processed',
    )
    // Addi espera 200 con el mismo cuerpo que envió.
    return res.status(200).json(body)
  } catch (err) {
    req.log?.error({ err, provider: 'addi', orderId, applicationId }, 'payment.webhook.processing_failed')
    captureError(err, { provider: 'addi', orderId, applicationId })
    return res.status(500).json({ error: 'Error procesando el callback' })
  }
})

// ─────────────────────────────────────────
// Transferencia manual (Nequi / Bancolombia / Bre-B)
// ─────────────────────────────────────────
const loadOwnOrder = async (orderId, actor) => {
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { payment: true } })
  if (!canAccessOrder(order, actor)) throw httpError(404, 'Orden no encontrada')
  return order
}

// POST /api/v1/payments/transfer/start — elige transferencia y devuelve las cuentas.
const startTransfer = async (order, req) => {
  if (!isTransferConfigured()) throw httpError(503, 'Pagos por transferencia no disponibles en este momento')
  const info = await BankTransfer.startTransfer(order)
  req.log?.info({ orderId: order.id }, 'payment.transfer.started')
  return info
}
router.post(
  '/transfer/start',
  isAuthOrGuest,
  requireVerifiedEmailUnlessGuest,
  paymentInitLimiter,
  async (req, res, next) => {
    try {
      if (!isTransferConfigured()) throw httpError(503, 'Pagos por transferencia no disponibles en este momento')
      const order = await loadPayableOrder(req.body?.orderId, req)
      return res.json(await startTransfer(order, req))
    } catch (err) {
      next(err)
    }
  },
)

// GET /api/v1/payments/transfer/:orderId — datos y estado (para la página de transferencia).
router.get('/transfer/:orderId', isAuthOrGuest, async (req, res, next) => {
  try {
    const order = await loadOwnOrder(req.params.orderId, req)
    const info = BankTransfer.getTransferInfo(order)
    return res.json({
      ...info,
      accounts: isTransferConfigured() ? info.accounts : [],
      orderStatus: order.status,
      needsReview: order.needsReview,
    })
  } catch (err) {
    next(err)
  }
})

// POST /api/v1/payments/transfer/:orderId/proof — sube el comprobante (campo "proof").
router.post(
  '/transfer/:orderId/proof',
  isAuthOrGuest,
  requireVerifiedEmailUnlessGuest,
  paymentInitLimiter,
  proofUpload.single('proof'),
  async (req, res, next) => {
    try {
      if (!isTransferConfigured()) throw httpError(503, 'Pagos por transferencia no disponibles en este momento')
      const order = await loadPayableOrder(req.params.orderId, req)
      const info = await BankTransfer.uploadProof(order, req.file)
      return res.status(201).json(info)
    } catch (err) {
      await cleanupTempFiles(req.file ? [req.file] : [])
      next(err)
    }
  },
)

// ─────────────────────────────────────────
// POST /api/v1/payments/verify/:orderId
// Respaldo del webhook: la página de resultado pide verificar el pago
// directamente con el proveedor (fuente de verdad) y lo procesa igual que un
// webhook (idempotente). Sirve si el webhook se demora o falla.
// ─────────────────────────────────────────
router.post('/verify/:orderId', isAuthOrGuest, paymentInitLimiter, async (req, res, next) => {
  try {
    const { orderId } = req.params
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, userId: true, mpPreferenceId: true, paymentProvider: true },
    })
    if (!canAccessOrder(order, req)) {
      throw httpError(404, 'Orden no encontrada')
    }

    // Addi (callback) y transferencia (aprobación del admin) no tienen API de
    // consulta: para ellos solo se devuelve el estado actual de la orden.
    const PROVIDER_KEYS = { MERCADOPAGO: 'mercadopago', WOMPI: 'wompi', ADDI: 'addi', BANK_TRANSFER: 'transfer' }
    const provider = req.body?.provider || PROVIDER_KEYS[order.paymentProvider] || 'wompi'
    const updates = []

    // Consultar al proveedor es "best effort": si su API falla, se registra y
    // se responde con el estado actual de la orden (el webhook sigue siendo la
    // vía principal). Nunca se propaga el error HTTP del proveedor al cliente.
    const safely = async (label, fn) => {
      try {
        return await fn()
      } catch (err) {
        req.log?.warn(
          { err: err.message, status: err.response?.status, orderId: order.id, provider: label },
          'payment.verify.provider_unavailable',
        )
        return null
      }
    }

    if (provider === 'wompi' && wompi.isWompiConfigured()) {
      let transactions = []
      if (req.body?.transactionId) {
        const t = await safely('wompi', () => wompi.getTransaction(String(req.body.transactionId)))
        if (t) transactions = [t]
      } else if (order.mpPreferenceId?.startsWith('KAES-') && process.env.WOMPI_PRIVATE_KEY) {
        transactions = (await safely('wompi', () => wompi.findTransactionsByReference(order.mpPreferenceId))) || []
      }
      for (const t of transactions) {
        if (wompi.orderIdFromReference(t.reference) !== order.id) continue
        updates.push({
          provider: 'WOMPI',
          providerPaymentId: t.id,
          status: mapWompiStatus(t.status),
          amount: Number(t.amount_in_cents) / 100,
          currency: t.currency,
          payload: { transaction: t },
        })
      }
    }

    if (provider === 'mercadopago' && isMercadoPagoConfigured()) {
      const paymentApi = new Payment(getMpClient())
      let payments = []
      // Si el cliente abandona el checkout, MercadoPago vuelve con
      // payment_id=null: solo se consulta por id si es numérico; si no, se
      // busca por la referencia de la orden.
      const paymentId = /^\d+$/.test(String(req.body?.paymentId ?? '')) ? String(req.body.paymentId) : null
      if (paymentId) {
        const p = await safely('mercadopago', () => paymentApi.get({ id: paymentId }))
        payments = p ? [p] : []
      } else {
        const found = await safely('mercadopago', () =>
          paymentApi.search({ options: { external_reference: order.id } }),
        )
        payments = found?.results || []
      }
      for (const p of payments) {
        if (p?.external_reference !== order.id) continue
        updates.push({
          provider: 'MERCADOPAGO',
          providerPaymentId: String(p.id),
          status: mapMercadoPagoStatus(p.status),
          amount: Number(p.transaction_amount),
          currency: p.currency_id,
          payload: {
            id: p.id,
            status: p.status,
            status_detail: p.status_detail,
            transaction_amount: p.transaction_amount,
          },
          fees: mpFees(p),
        })
      }
    }

    for (const u of updates) {
      await processPaymentUpdate({ ...u, orderId: order.id, source: 'verify' })
    }

    const fresh = await prisma.order.findUnique({
      where: { id: order.id },
      select: {
        id: true,
        status: true,
        paidAt: true,
        total: true,
        needsReview: true,
        payment: { select: { status: true, provider: true } },
      },
    })
    return res.json(await withDeclineReason(fresh))
  } catch (err) {
    next(err)
  }
})

// ─────────────────────────────────────────
// GET /api/v1/payments/status/:orderId
// ─────────────────────────────────────────
router.get('/status/:orderId', isAuthOrGuest, async (req, res, next) => {
  try {
    const order = await prisma.order.findUnique({
      where: { id: req.params.orderId },
      select: {
        id: true,
        status: true,
        paidAt: true,
        total: true,
        userId: true,
        needsReview: true,
        payment: { select: { status: true, provider: true } },
      },
    })
    if (!canAccessOrder(order, req)) {
      return res.status(404).json({ error: 'Orden no encontrada' })
    }
    const { userId, ...rest } = order
    return res.json(await withDeclineReason(rest))
  } catch (err) {
    next(err)
  }
})

// ─────────────────────────────────────────
// POST /api/v1/payments/start { orderId, method }
// Inicia el pago con el método elegido; si la pasarela falla (caída, timeout,
// error 5xx, no disponible) prueba automáticamente las demás activas.
// ─────────────────────────────────────────
const STARTERS = {
  wompi: { provider: 'WOMPI', run: startWompi },
  mercadopago: { provider: 'MERCADOPAGO', run: startMercadoPago },
  addi: { provider: 'ADDI', run: startAddi },
  transfer: { provider: 'BANK_TRANSFER', run: startTransfer },
}
// Orden de reemplazo: pasarelas con tarjeta/PSE primero, transferencia al final.
const FALLBACK_ORDER = ['wompi', 'mercadopago', 'addi', 'transfer']
const START_TIMEOUT_MS = 12_000

const withTimeout = (promise, ms, label) => {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(httpError(504, `${label} no respondió a tiempo`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

router.post('/start', isAuthOrGuest, requireVerifiedEmailUnlessGuest, paymentInitLimiter, async (req, res, next) => {
  try {
    const requested = String(req.body?.method || '')
    if (!STARTERS[requested]) throw httpError(400, 'Método de pago no válido')

    // Las validaciones de la orden (pagada, en revisión, sin stock…) no activan el fallback.
    const order = await loadPayableOrder(req.body?.orderId, req)
    const chain = [requested, ...FALLBACK_ORDER.filter((m) => m !== requested)]
    const failures = []

    for (const method of chain) {
      try {
        const result = await withTimeout(STARTERS[method].run(order, req), START_TIMEOUT_MS, method)
        // Transferencia ya guarda su propio proveedor; los demás lo fijan en su starter.
        if (failures.length) {
          req.log?.warn({ orderId: order.id, requested, used: method, failures }, 'payment.fallback_used')
          captureError(new Error(`Fallback de pago: ${requested} → ${method}`), { orderId: order.id, failures })
        }
        return res.json({
          method,
          requestedMethod: requested,
          fallback: method !== requested,
          ...(method === 'transfer'
            ? { redirectPath: `/checkout/transferencia?orderId=${encodeURIComponent(order.id)}` }
            : { checkoutUrl: result.checkoutUrl }),
        })
      } catch (err) {
        const status = err.status || 500
        // 503 = método no configurado; 409 ADDI_AMOUNT_OUT_OF_RANGE = no aplica a este monto.
        // 5xx/timeouts/errores del SDK = la pasarela falló. Todos pasan al siguiente.
        // Cualquier otro 4xx es un error del cliente/orden: no tiene sentido reintentar.
        const skippable = status >= 500 || err.code === 'ADDI_AMOUNT_OUT_OF_RANGE'
        if (!skippable) throw err
        failures.push({ method, status, message: err.message })
        req.log?.warn({ orderId: order.id, method, status, err: err.message }, 'payment.start_failed')
      }
    }

    req.log?.error({ orderId: order.id, requested, failures }, 'payment.all_gateways_failed')
    captureError(new Error('Ninguna pasarela de pago respondió'), { orderId: order.id, failures })
    // Respuesta directa: el middleware de errores enmascara el mensaje de los 5xx.
    return res.status(503).json({
      error:
        'No pudimos conectar con ninguna pasarela de pago en este momento. Tu pedido quedó creado: intenta de nuevo en unos minutos.',
      code: 'NO_PAYMENT_GATEWAY',
    })
  } catch (err) {
    next(err)
  }
})

// ─────────────────────────────────────────
// GET /api/v1/payments/methods — qué pasarelas están activas
// ─────────────────────────────────────────
router.get('/methods', (req, res) => {
  res.json({
    wompi: wompi.isWompiConfigured(),
    mercadopago: isMercadoPagoConfigured() && process.env.MP_ENABLED !== 'false',
    addi: addi.isAddiConfigured(),
    transfer: isTransferConfigured(),
    // El checkout solo ofrece "factura a tu nombre" si de verdad se emiten facturas.
    einvoice: isEinvoiceEnabled(),
  })
})

export default router
