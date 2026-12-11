import { prisma } from '../config/prisma.js'
import { tryDeductStockForItems, restoreStockForItems } from './stock.service.js'
import { proofUrl } from './bank-transfer.service.js'
import { withGuestCustomer } from './guest.service.js'
import { computeOrderProfit } from './profit.service.js'

const ORDER_INCLUDE = {
  user: {
    select: { id: true, name: true, email: true, phone: true },
  },
  electronicDocuments: {
    select: { type: true, status: true, fullNumber: true },
  },
  items: {
    include: {
      product: {
        select: {
          id: true,
          name: true,
          slug: true,
          images: { where: { isMain: true }, take: 1 },
        },
      },
      variant: true,
    },
    // Campos internos ocultos por defecto (config/prisma.js): el admin los ve.
    omit: { unitCost: false },
  },
  payment: { omit: { providerFee: false, taxWithheld: false, netReceived: false } },
  shippingAddress: true,
  statusLogs: {
    orderBy: { createdAt: 'asc' },
    include: { changedBy: { select: { id: true, name: true, email: true, role: true } } },
  },
  carrier: true,
  shipmentEvents: { orderBy: { occurredAt: 'desc' } },
}

// Orden para el admin: datos del invitado + ganancia calculada.
const presentOrder = (order) => order && { ...withGuestCustomer(order), profit: computeOrderProfit(order) }

const buildListWhere = ({ status, statusIn, userId, dateFrom, dateTo, search, needsReview }) => {
  const where = {}
  // statusIn limita los estados visibles (portal del equipo); status filtra dentro de ellos.
  if (Array.isArray(statusIn)) where.status = { in: status ? statusIn.filter((s) => s === status) : statusIn }
  else if (status) where.status = status
  if (needsReview === 'true' || needsReview === true) where.needsReview = true
  if (userId) where.userId = userId

  if (dateFrom || dateTo) {
    where.createdAt = {}
    if (dateFrom) where.createdAt.gte = new Date(dateFrom)
    if (dateTo) where.createdAt.lte = new Date(dateTo)
  }

  if (search) {
    where.OR = [
      { id: { contains: search, mode: 'insensitive' } },
      { user: { name: { contains: search, mode: 'insensitive' } } },
      { user: { email: { contains: search, mode: 'insensitive' } } },
      { guestEmail: { contains: search, mode: 'insensitive' } },
      { guestName: { contains: search, mode: 'insensitive' } },
      { notes: { contains: search, mode: 'insensitive' } },
      { trackingNumber: { contains: search, mode: 'insensitive' } },
    ]
  }

  return where
}

export const listOrders = async ({
  page = 1,
  limit = 20,
  status,
  statusIn,
  userId,
  dateFrom,
  dateTo,
  search,
  needsReview,
} = {}) => {
  const where = buildListWhere({ status, statusIn, userId, dateFrom, dateTo, search, needsReview })
  const skip = (page - 1) * limit

  const [orders, total] = await Promise.all([
    prisma.order.findMany({
      where,
      skip,
      take: Number(limit),
      include: ORDER_INCLUDE,
      orderBy: { createdAt: 'desc' },
    }),
    prisma.order.count({ where }),
  ])

  return {
    orders: orders.map(withGuestCustomer),
    total,
    page: Number(page),
    totalPages: Math.ceil(total / limit),
  }
}

export const getOrderById = async (id) => {
  const order = await prisma.order.findUnique({
    where: { id },
    include: ORDER_INCLUDE,
  })
  if (!order) {
    const err = new Error('Orden no encontrada')
    err.status = 404
    throw err
  }
  // Comprobante de transferencia: URL firmada (el archivo es privado en Cloudinary).
  return { ...presentOrder(order), paymentProofUrl: proofUrl(order.paymentProofPublicId) }
}

// Transiciones permitidas desde el admin.
export const ALLOWED_TRANSITIONS = {
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PROCESSING', 'SHIPPED', 'CANCELLED', 'REFUNDED'],
  PROCESSING: ['SHIPPED', 'CANCELLED', 'REFUNDED'],
  SHIPPED: ['DELIVERED', 'REFUNDED'],
  DELIVERED: ['REFUNDED'],
  CANCELLED: [],
  REFUNDED: [],
}

const conflict = (message) => Object.assign(new Error(message), { status: 409 })

// Pasarelas que confirman el pago por sí mismas (webhook / verificación).
const GATEWAY_PROVIDERS = ['MERCADOPAGO', 'WOMPI', 'ADDI']

/**
 * Cambia el estado de una orden y registra el cambio en OrderStatusLog, todo
 * en una transacción con la orden bloqueada.
 *
 *  - PENDING → CONFIRMED (pago manual, p. ej. transferencia): descuenta stock.
 *  - → CANCELLED / REFUNDED: devuelve stock SÓLO si se había descontado
 *    (stockDeducted). Cancelar una orden sin pagar no toca el inventario.
 *  - El reembolso del dinero se hace en el panel de Wompi/MercadoPago.
 */
export const updateOrderStatus = async (orderId, toStatus, { changedById, note } = {}) => {
  return prisma.$transaction(
    async (tx) => {
      const locked = await tx.$queryRaw`SELECT "id" FROM "orders" WHERE "id" = ${orderId} FOR UPDATE`
      if (locked.length === 0) {
        const err = new Error('Orden no encontrada')
        err.status = 404
        throw err
      }
      const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: true } })

      if (order.status === toStatus) {
        return {
          ...presentOrder(await tx.order.findUnique({ where: { id: orderId }, include: ORDER_INCLUDE })),
          changed: false,
        }
      }

      const allowed = ALLOWED_TRANSITIONS[order.status] || []
      if (!allowed.includes(toStatus)) {
        throw conflict(`No se puede pasar una orden de ${order.status} a ${toStatus}`)
      }

      // Las órdenes de pasarela (MercadoPago, Wompi, Addi) se confirman solas
      // cuando la pasarela aprueba el pago. Confirmarlas a mano sin un pago
      // aprobado registraría una venta que nunca se cobró.
      if (toStatus === 'CONFIRMED' && GATEWAY_PROVIDERS.includes(order.paymentProvider)) {
        const payment = await tx.payment.findUnique({ where: { orderId }, select: { status: true } })
        if (payment?.status !== 'COMPLETED') {
          throw Object.assign(
            conflict(
              'Esta orden se paga por pasarela y no tiene un pago aprobado. Se confirma sola cuando la pasarela aprueba el pago; revisa su panel antes de confirmarla.',
            ),
            { code: 'PAYMENT_NOT_APPROVED' },
          )
        }
      }

      const data = { status: toStatus }

      if (toStatus === 'CONFIRMED' && !order.stockDeducted) {
        const stock = await tryDeductStockForItems(tx, order.items)
        if (!stock.ok) {
          throw Object.assign(conflict('No hay stock suficiente para confirmar esta orden'), {
            code: 'INSUFFICIENT_STOCK',
            details: stock.shortages,
          })
        }
        data.stockDeducted = true
        data.paidAt = order.paidAt ?? new Date()
      }

      if ((toStatus === 'CANCELLED' || toStatus === 'REFUNDED') && order.stockDeducted) {
        await restoreStockForItems(tx, order.items)
        data.stockDeducted = false
      }

      if (toStatus === 'CANCELLED' || toStatus === 'REFUNDED' || toStatus === 'DELIVERED') {
        data.needsReview = false
      }

      // Fechas del envío para el rastreo del cliente (si la guía no las puso ya).
      if (toStatus === 'SHIPPED' && !order.shippedAt) data.shippedAt = new Date()
      if (toStatus === 'DELIVERED') {
        data.deliveredAt = order.deliveredAt ?? new Date()
        data.shipmentStatus = 'DELIVERED'
        if (!order.shippedAt) data.shippedAt = data.deliveredAt
      }

      await tx.order.update({ where: { id: orderId }, data })

      await tx.orderStatusLog.create({
        data: {
          orderId,
          fromStatus: order.status,
          toStatus,
          changedById: changedById || null,
          note: note || null,
        },
      })

      return {
        ...presentOrder(await tx.order.findUnique({ where: { id: orderId }, include: ORDER_INCLUDE })),
        changed: true,
      }
    },
    { timeout: 15_000 },
  )
}

/** Marca una orden como revisada (quita la alerta needsReview). */
export const resolveReview = async (orderId, { changedById, note } = {}) => {
  const order = await prisma.order.findUnique({ where: { id: orderId } })
  if (!order) {
    const err = new Error('Orden no encontrada')
    err.status = 404
    throw err
  }
  await prisma.$transaction([
    prisma.order.update({ where: { id: orderId }, data: { needsReview: false } }),
    prisma.orderStatusLog.create({
      data: {
        orderId,
        fromStatus: order.status,
        toStatus: order.status,
        changedById: changedById || null,
        note: `Revisión resuelta${note ? `: ${note}` : ''} (motivo original: ${order.reviewNote || '—'})`,
      },
    }),
  ])
  return presentOrder(await prisma.order.findUnique({ where: { id: orderId }, include: ORDER_INCLUDE }))
}
