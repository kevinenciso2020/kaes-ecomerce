import crypto from 'node:crypto'
import { prisma } from '../config/prisma.js'
import { logger } from '../config/logger.js'
import {
  enviaConfig,
  isEnviaConfigured,
  enviaTrack,
  enviaAvailableCarriers,
  verifyEnviaWebhook,
} from '../config/envia.js'
import { updateOrderStatus, getOrderById as getAdminOrder } from './admin-orders.service.js'
import { withGuestCustomer } from './guest.service.js'
import {
  SHIPMENT_STATUS_LABELS,
  mapEnviaStatus,
  guessStatusFromText,
  parseCarrierDate,
  buildTrackingUrl,
  normalizeTrackingTemplate,
} from './shipping-status.js'

const log = logger.child({ component: 'shipping' })

const httpError = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra })

// Estados de la orden en los que se puede asignar o cambiar la guía.
const SHIPPABLE_STATUSES = ['CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED']
// Estados de rastreo que significan "el paquete ya salió".
const MOVING_STATUSES = ['PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'EXCEPTION']

// ─────────────────────────────────────────
// Transportadoras
// ─────────────────────────────────────────

export const listCarriers = async ({ activeOnly = false } = {}, db = prisma) =>
  db.shippingCarrier.findMany({
    where: activeOnly ? { isActive: true } : undefined,
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  })

/** Cambia nombre, enlace de rastreo, código en Envia, orden o si está activa. */
export const updateCarrier = async (code, patch, db = prisma) => {
  const carrier = await db.shippingCarrier.findUnique({ where: { code } })
  if (!carrier) throw httpError(404, 'Transportadora no encontrada')

  const data = {}
  if (patch.name !== undefined) {
    const name = String(patch.name).trim()
    if (!name) throw httpError(400, 'El nombre no puede quedar vacío')
    data.name = name.slice(0, 80)
  }
  if (patch.trackingUrl !== undefined) data.trackingUrl = normalizeTrackingTemplate(patch.trackingUrl)
  if (patch.enviaCode !== undefined) {
    const v = String(patch.enviaCode ?? '')
      .trim()
      .toLowerCase()
    data.enviaCode = v ? v.slice(0, 40) : null
  }
  if (patch.isActive !== undefined) data.isActive = Boolean(patch.isActive)
  if (patch.sortOrder !== undefined) data.sortOrder = Number.parseInt(patch.sortOrder, 10) || 0

  return db.shippingCarrier.update({ where: { code }, data })
}

// ─────────────────────────────────────────
// Integraciones
// ─────────────────────────────────────────

const backendUrl = () => (process.env.BACKEND_URL || '').replace(/\/$/, '')

export const ENVIA_WEBHOOK_PATH = '/api/v1/shipping/webhooks/envia'

/** Estado de las integraciones para el panel (sin exponer secretos). */
export const integrationsStatus = () => {
  const cfg = enviaConfig()
  return {
    envia: {
      configured: isEnviaConfigured(),
      env: cfg.env,
      webhookSecretSet: Boolean(cfg.webhookSecret),
      webhookUrl: backendUrl() ? `${backendUrl()}${ENVIA_WEBHOOK_PATH}` : ENVIA_WEBHOOK_PATH,
      panelUrl: `${cfg.panelUrl}/settings/developers`,
      docsUrl: 'https://docs.envia.com',
    },
  }
}

export const getShippingOverview = async () => ({
  carriers: await listCarriers(),
  integrations: integrationsStatus(),
})

/** Transportadoras que Envia tiene habilitadas en la cuenta (para llenar `enviaCode`). */
export const listEnviaCarriers = async () => {
  if (!isEnviaConfigured()) throw httpError(409, 'Envia.com no está configurado (falta ENVIA_API_KEY)')
  const rows = await enviaAvailableCarriers()
  return rows
    .map((c) => ({
      code: c.name ?? c.carrier ?? c.code ?? null,
      name: c.description ?? c.carrierDescription ?? c.name ?? null,
      services: Array.isArray(c.services)
        ? c.services.map((s) => s.name ?? s.service ?? s.description).filter(Boolean)
        : [],
    }))
    .filter((c) => c.code)
}

// ─────────────────────────────────────────
// Tablero de despachos
// ─────────────────────────────────────────

const BOARD_VIEWS = {
  to_ship: { status: { in: ['CONFIRMED', 'PROCESSING'] } },
  in_transit: { status: 'SHIPPED' },
  delivered: { status: 'DELIVERED' },
}

const BOARD_SELECT = {
  id: true,
  status: true,
  total: true,
  createdAt: true,
  paidAt: true,
  userId: true,
  guestEmail: true,
  guestName: true,
  guestPhone: true,
  guestShipping: true,
  carrierCode: true,
  trackingNumber: true,
  shipmentProvider: true,
  shipmentStatus: true,
  shippedAt: true,
  deliveredAt: true,
  estimatedDeliveryAt: true,
  user: { select: { name: true, email: true, phone: true } },
  shippingAddress: true,
  carrier: { select: { code: true, name: true, trackingUrl: true } },
  _count: { select: { items: true } },
}

export const listShipmentBoard = async ({ view = 'to_ship', page = 1, limit = 20, search } = {}) => {
  const base = BOARD_VIEWS[view] || BOARD_VIEWS.to_ship
  const where = { ...base }
  if (search) {
    where.OR = [
      { id: { contains: search, mode: 'insensitive' } },
      { trackingNumber: { contains: search, mode: 'insensitive' } },
      { user: { name: { contains: search, mode: 'insensitive' } } },
      { user: { email: { contains: search, mode: 'insensitive' } } },
      { guestName: { contains: search, mode: 'insensitive' } },
      { guestEmail: { contains: search, mode: 'insensitive' } },
    ]
  }
  const take = Math.min(Number(limit) || 20, 100)
  const skip = (Math.max(Number(page) || 1, 1) - 1) * take

  const [orders, total, toShip, inTransit, delivered] = await Promise.all([
    prisma.order.findMany({
      where,
      select: BOARD_SELECT,
      skip,
      take,
      // Por despachar: lo más antiguo primero (lleva más tiempo esperando).
      orderBy: view === 'to_ship' ? { createdAt: 'asc' } : { updatedAt: 'desc' },
    }),
    prisma.order.count({ where }),
    prisma.order.count({ where: BOARD_VIEWS.to_ship }),
    prisma.order.count({ where: BOARD_VIEWS.in_transit }),
    prisma.order.count({ where: BOARD_VIEWS.delivered }),
  ])

  return {
    orders: orders.map((o) => ({
      ...withGuestCustomer(o),
      trackingUrl: o.trackingNumber ? buildTrackingUrl(o.carrier?.trackingUrl, o.trackingNumber) : null,
    })),
    total,
    page: Math.max(Number(page) || 1, 1),
    totalPages: Math.ceil(total / take),
    counts: { to_ship: toShip, in_transit: inTransit, delivered },
  }
}

// ─────────────────────────────────────────
// Guía y novedades
// ─────────────────────────────────────────

const eventKeyFor = (...parts) =>
  crypto
    .createHash('sha256')
    .update(parts.map((p) => String(p ?? '')).join('|'))
    .digest('hex')
    .slice(0, 40)

/**
 * Guarda novedades del envío (las repetidas por `eventKey` se ignoran), deja en la
 * orden el estado de la más reciente y mueve la orden: SHIPPED cuando el paquete
 * ya salió y DELIVERED cuando la transportadora lo entregó.
 */
export const recordShipmentEvents = async (
  orderId,
  events,
  { source = 'MANUAL', createdById = null, note: customNote, autoShip = true } = {},
) => {
  const rows = events
    .filter((e) => e && e.status && e.description)
    .map((e) => ({
      orderId,
      status: e.status,
      description: String(e.description).slice(0, 500),
      location: e.location ? String(e.location).slice(0, 200) : null,
      occurredAt: e.occurredAt instanceof Date ? e.occurredAt : parseCarrierDate(e.occurredAt) || new Date(),
      source,
      eventKey: e.eventKey || null,
      createdById,
    }))
  if (rows.length === 0) return { inserted: 0, shippedNow: false, deliveredNow: false }

  const { count } = await prisma.shipmentEvent.createMany({ data: rows, skipDuplicates: true })

  const latest = await prisma.shipmentEvent.findFirst({
    where: { orderId },
    orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
  })
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { status: true, shippedAt: true, deliveredAt: true },
  })
  if (!order) throw httpError(404, 'Orden no encontrada')

  const data = { shipmentStatus: latest?.status ?? null }
  if (latest && MOVING_STATUSES.includes(latest.status) && !order.shippedAt) data.shippedAt = latest.occurredAt
  if (latest?.status === 'DELIVERED' && !order.deliveredAt) data.deliveredAt = latest.occurredAt
  await prisma.order.update({ where: { id: orderId }, data })

  let shippedNow = false
  let deliveredNow = false
  const note =
    customNote ||
    (source === 'MANUAL' ? 'Novedad del envío' : `Actualizado por ${source === 'ENVIA' ? 'Envia.com' : source}`)
  if (
    autoShip &&
    latest &&
    ['CONFIRMED', 'PROCESSING'].includes(order.status) &&
    (MOVING_STATUSES.includes(latest.status) || latest.status === 'DELIVERED')
  ) {
    shippedNow = (await updateOrderStatus(orderId, 'SHIPPED', { changedById: createdById, note })).changed
  }
  if (latest?.status === 'DELIVERED' && (order.status === 'SHIPPED' || shippedNow)) {
    deliveredNow = (
      await updateOrderStatus(orderId, 'DELIVERED', { changedById: createdById, note: `${note}: entregado` })
    ).changed
  }

  return { inserted: count, shippedNow, deliveredNow }
}

/**
 * Asigna (o corrige) la transportadora y el número de guía. Con `markShipped`
 * la orden pasa a SHIPPED. Devuelve la orden del admin y si se despachó ahora
 * (para avisar al cliente por correo).
 */
export const setShipment = async (orderId, input, { userId = null } = {}) => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, status: true, trackingNumber: true, carrierCode: true, shipmentStatus: true },
  })
  if (!order) throw httpError(404, 'Orden no encontrada')
  if (!SHIPPABLE_STATUSES.includes(order.status)) {
    throw httpError(409, 'Solo se puede asignar la guía a pedidos pagados (confirmados, en proceso o enviados)')
  }

  const carrier = await prisma.shippingCarrier.findUnique({ where: { code: input.carrierCode } })
  if (!carrier) throw httpError(400, 'Transportadora no válida')
  if (!carrier.isActive && carrier.code !== order.carrierCode) throw httpError(400, `${carrier.name} está desactivada`)

  const provider = input.provider || 'MANUAL'
  if (provider === 'ENVIA' && !isEnviaConfigured()) {
    throw httpError(409, 'Envia.com no está configurado: deja el rastreo en manual o configura ENVIA_API_KEY')
  }

  const trackingNumber = String(input.trackingNumber || '')
    .trim()
    .toUpperCase()
  if (!trackingNumber && carrier.code !== 'mensajero') throw httpError(400, 'Escribe el número de guía')

  const changedGuide = trackingNumber !== (order.trackingNumber || '') || carrier.code !== order.carrierCode
  const estimated = input.estimatedDeliveryAt ? parseCarrierDate(input.estimatedDeliveryAt) : null

  await prisma.order.update({
    where: { id: orderId },
    data: {
      carrierCode: carrier.code,
      trackingNumber: trackingNumber || null,
      shipmentProvider: provider,
      estimatedDeliveryAt: input.estimatedDeliveryAt === null ? null : (estimated ?? undefined),
      shipmentStatus: order.shipmentStatus ?? 'LABEL_CREATED',
      ...(changedGuide ? { trackingSyncedAt: null } : {}),
    },
  })

  // Despachar = entregar el paquete a la transportadora: la novedad queda como
  // "recogido" y recordShipmentEvents pasa la orden a SHIPPED.
  const markShipped = input.markShipped !== false && ['CONFIRMED', 'PROCESSING'].includes(order.status)
  const note = trackingNumber ? `Guía ${trackingNumber} (${carrier.name})` : `Despachado con ${carrier.name}`
  let shippedNow = false

  if (changedGuide) {
    // Pedido ya enviado/entregado: es una corrección de la guía y no cambia su estado.
    const alreadyOut = ['SHIPPED', 'DELIVERED'].includes(order.status)
    const guideText = trackingNumber ? ` con la guía ${trackingNumber}` : ''
    const res = await recordShipmentEvents(
      orderId,
      [
        {
          status: alreadyOut
            ? order.shipmentStatus && order.shipmentStatus !== 'LABEL_CREATED'
              ? order.shipmentStatus
              : 'IN_TRANSIT'
            : markShipped
              ? 'PICKED_UP'
              : 'LABEL_CREATED',
          description: alreadyOut
            ? `Datos del envío actualizados: ${carrier.name}${guideText}`
            : markShipped
              ? `Paquete entregado a ${carrier.name}${guideText}`
              : `Guía ${trackingNumber} creada con ${carrier.name}`,
          occurredAt: new Date(),
        },
      ],
      { source: 'MANUAL', createdById: userId, note, autoShip: markShipped },
    )
    shippedNow = res.shippedNow
  } else if (markShipped) {
    shippedNow = (await updateOrderStatus(orderId, 'SHIPPED', { changedById: userId, note })).changed
  }

  return { order: await getAdminOrder(orderId), shippedNow }
}

/** Novedad escrita a mano por el admin (p. ej. "En reparto en Pasto"). */
export const addShipmentEvent = async (orderId, input, { userId = null } = {}) => {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { status: true } })
  if (!order) throw httpError(404, 'Orden no encontrada')
  if (!SHIPPABLE_STATUSES.includes(order.status)) throw httpError(409, 'Este pedido no está en envío')

  const occurredAt = input.occurredAt ? parseCarrierDate(input.occurredAt) : new Date()
  const result = await recordShipmentEvents(
    orderId,
    [
      {
        status: input.status,
        description: String(input.description || SHIPMENT_STATUS_LABELS[input.status] || '').trim(),
        location: input.location,
        occurredAt: occurredAt || new Date(),
      },
    ],
    { source: 'MANUAL', createdById: userId },
  )

  return { order: await getAdminOrder(orderId), ...result }
}

// ─────────────────────────────────────────
// Envia.com: consulta y webhook
// ─────────────────────────────────────────

/** Convierte una respuesta de /ship/generaltrack/ en novedades nuestras. */
export const eventsFromEnviaTracking = (item) => {
  const trackingNumber = item.trackingNumber
  const history = Array.isArray(item.eventHistory) ? item.eventHistory : []
  const events = history.map((h) => {
    const text = [h.event, h.description].filter(Boolean).join(' — ')
    return {
      status: guessStatusFromText(text),
      description: text || 'Actualización de la transportadora',
      location: h.location || null,
      occurredAt: parseCarrierDate(h.date) || new Date(),
      eventKey: `envia:${eventKeyFor(trackingNumber, h.date, h.event, h.location)}`,
    }
  })
  // El estado general manda sobre el último evento (el texto puede ser ambiguo).
  const overall = mapEnviaStatus(item.status)
  if (overall && events.length > 0) {
    const last = events.reduce((a, b) => (b.occurredAt >= a.occurredAt ? b : a))
    last.status = overall
  } else if (overall) {
    events.push({
      status: overall,
      description: item.informationDetail || SHIPMENT_STATUS_LABELS[overall],
      occurredAt: parseCarrierDate(item.deliveredAt || item.shippedAt || item.createdAt) || new Date(),
      eventKey: `envia:${eventKeyFor(trackingNumber, 'status', item.status)}`,
    })
  }
  return {
    events,
    estimatedDeliveryAt: parseCarrierDate(item.estimatedDelivery),
  }
}

/** Consulta en Envia el rastreo de una orden despachada por ese integrador. */
export const syncShipment = async (orderId) => {
  if (!isEnviaConfigured()) throw httpError(409, 'Envia.com no está configurado (falta ENVIA_API_KEY)')
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, trackingNumber: true, shipmentProvider: true },
  })
  if (!order) throw httpError(404, 'Orden no encontrada')
  if (!order.trackingNumber) throw httpError(409, 'El pedido no tiene número de guía')
  if (order.shipmentProvider !== 'ENVIA')
    throw httpError(409, 'Este envío se rastrea a mano: cambia el rastreo a Envia.com para consultarlo')

  const [item] = await enviaTrack([order.trackingNumber])
  const parsed = item ? eventsFromEnviaTracking(item) : { events: [], estimatedDeliveryAt: null }
  const result = await recordShipmentEvents(orderId, parsed.events, { source: 'ENVIA' })
  await prisma.order.update({
    where: { id: orderId },
    data: {
      trackingSyncedAt: new Date(),
      ...(parsed.estimatedDeliveryAt ? { estimatedDeliveryAt: parsed.estimatedDeliveryAt } : {}),
    },
  })
  return result
}

const SYNC_EVERY_MS = 2 * 60 * 60 * 1000

/** Paso del job de mantenimiento: refresca los envíos de Envia que siguen en camino. */
export const syncActiveShipments = async ({ limit = 25 } = {}) => {
  if (!isEnviaConfigured()) return { checked: 0, updated: 0 }
  const stale = new Date(Date.now() - SYNC_EVERY_MS)
  const orders = await prisma.order.findMany({
    where: {
      status: 'SHIPPED',
      shipmentProvider: 'ENVIA',
      trackingNumber: { not: null },
      OR: [{ trackingSyncedAt: null }, { trackingSyncedAt: { lt: stale } }],
    },
    select: { id: true },
    orderBy: { trackingSyncedAt: { sort: 'asc', nulls: 'first' } },
    take: limit,
  })
  let updated = 0
  for (const o of orders) {
    try {
      const r = await syncShipment(o.id)
      if (r.inserted) updated++
    } catch (err) {
      log.warn({ err, orderId: o.id }, 'shipping.sync_failed')
    }
  }
  return { checked: orders.length, updated }
}

/**
 * Webhook de Envia (tipos simpleTracking / ecommerceTracking). Una guía que no
 * es de ningún pedido se ignora con 200 para que Envia no la reintente.
 */
export const handleEnviaWebhook = async ({ headers, rawBody }) => {
  const check = verifyEnviaWebhook({ headers, rawBody })
  if (!check.valid) throw httpError(401, 'Firma del webhook inválida', { reason: check.reason })

  let payload
  try {
    payload = JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody))
  } catch {
    throw httpError(400, 'Cuerpo del webhook inválido')
  }
  const data = payload?.data || {}
  const trackingNumber = String(data.trackingNumber || data.tracking_number || '')
    .trim()
    .toUpperCase()
  const status = mapEnviaStatus(data.status)
  if (!trackingNumber || !status) return { ignored: true, reason: 'sin_guia_o_estado' }

  const order = await prisma.order.findFirst({
    where: { trackingNumber },
    select: { id: true },
    orderBy: { createdAt: 'desc' },
  })
  if (!order) return { ignored: true, reason: 'guia_desconocida' }

  const result = await recordShipmentEvents(
    order.id,
    [
      {
        status,
        description: data.status_description || SHIPMENT_STATUS_LABELS[status],
        location: data.location || null,
        occurredAt: parseCarrierDate(payload.created_at) || new Date(),
        eventKey: `envia:${check.webhookId || eventKeyFor(trackingNumber, data.status, payload.created_at)}`,
      },
    ],
    { source: 'ENVIA' },
  )

  return { orderId: order.id, ...result }
}

// ─────────────────────────────────────────
// Vista del cliente
// ─────────────────────────────────────────

/** Include de Prisma para que el cliente vea su envío. */
export const CUSTOMER_TRACKING_INCLUDE = {
  carrier: { select: { name: true, trackingUrl: true } },
  shipmentEvents: {
    orderBy: { occurredAt: 'desc' },
    select: { id: true, status: true, description: true, location: true, occurredAt: true },
  },
}

/**
 * Resume el envío para el cliente (sin datos internos). Se añade como
 * `order.tracking`; quita `carrier` y `shipmentEvents` de la respuesta.
 */
export const withCustomerTracking = (order) => {
  if (!order) return order
  const { carrier, shipmentEvents, shipmentProvider, trackingSyncedAt, ...rest } = order
  const hasShipment = Boolean(order.carrierCode || order.trackingNumber || shipmentEvents?.length)
  return {
    ...rest,
    tracking: hasShipment
      ? {
          carrierName: carrier?.name ?? null,
          trackingNumber: order.trackingNumber ?? null,
          trackingUrl: buildTrackingUrl(carrier?.trackingUrl, order.trackingNumber),
          status: order.shipmentStatus ?? null,
          statusLabel: order.shipmentStatus ? SHIPMENT_STATUS_LABELS[order.shipmentStatus] : null,
          shippedAt: order.shippedAt ?? null,
          deliveredAt: order.deliveredAt ?? null,
          estimatedDeliveryAt: order.estimatedDeliveryAt ?? null,
          events: (shipmentEvents || []).map((e) => ({ ...e, statusLabel: SHIPMENT_STATUS_LABELS[e.status] })),
        }
      : null,
  }
}
