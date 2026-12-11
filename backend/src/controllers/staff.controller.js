import * as Staff from '../services/staff.service.js'
import * as AdminOrders from '../services/admin-orders.service.js'
import * as AdminProducts from '../services/admin-products.service.js'
import * as AdminService from '../services/admin.service.js'
import * as Contact from '../services/contact.service.js'
import * as Dashboard from '../services/dashboard.service.js'
import { getCurrentRate } from '../services/tax-settings.service.js'
import * as Shipping from '../services/shipping.service.js'
import { isEnviaConfigured } from '../config/envia.js'
import { sendOrderShipped } from '../services/email.service.js'
import { STAFF_PERMISSIONS as P, STAFF_ORDER_TARGETS, PREPARE_VISIBLE_STATUSES } from '../config/staff-permissions.js'

const httpError = (status, message) => Object.assign(new Error(message), { status })
const has = (req, perm) => req.staffPermissions.has(perm)
const activity = (req, action, extra) => Staff.recordActivity(req.user.id, action, extra)

// ── Perfil ──────────────────────────────────────────

export const me = async (req, res, next) => {
  try {
    res.json(await Staff.getMyProfile(req.user.id))
  } catch (err) {
    next(err)
  }
}

// ── Pedidos ─────────────────────────────────────────

// Sólo «Preparar pedidos» (sin «Pedidos»): ve únicamente los pagados por despachar.
const prepareOnly = (req) => !has(req, P.ORDERS_MANAGE)

// El equipo no ve datos del pago más allá de su estado.
const presentOrder = (o) =>
  o && {
    ...o,
    payment: o.payment ? { status: o.payment.status, provider: o.payment.provider } : null,
  }

export const listOrders = async (req, res, next) => {
  try {
    const { page, limit, status, search } = req.query
    const result = await AdminOrders.listOrders({
      page: Number(page) || 1,
      limit: Math.min(Number(limit) || 20, 50),
      status,
      search,
      ...(prepareOnly(req) ? { statusIn: PREPARE_VISIBLE_STATUSES } : {}),
    })
    res.json({ ...result, orders: result.orders.map(presentOrder) })
  } catch (err) {
    next(err)
  }
}

const loadVisibleOrder = async (req) => {
  const order = await AdminOrders.getOrderById(req.params.id)
  if (prepareOnly(req) && !PREPARE_VISIBLE_STATUSES.includes(order.status)) throw httpError(404, 'Orden no encontrada')
  return order
}

export const getOrder = async (req, res, next) => {
  try {
    res.json(presentOrder(await loadVisibleOrder(req)))
  } catch (err) {
    next(err)
  }
}

export const updateOrderStatus = async (req, res, next) => {
  try {
    const target = req.body.status
    const allowed = new Set([
      ...(has(req, P.ORDERS_MANAGE) ? STAFF_ORDER_TARGETS[P.ORDERS_MANAGE] : []),
      ...(has(req, P.ORDERS_PREPARE) ? STAFF_ORDER_TARGETS[P.ORDERS_PREPARE] : []),
    ])
    if (!allowed.has(target)) throw httpError(403, 'No puedes pasar un pedido a ese estado. Pídeselo al administrador.')
    const before = await loadVisibleOrder(req)
    const order = await AdminOrders.updateOrderStatus(req.params.id, target, {
      changedById: req.user.id,
      note: req.body.note,
    })
    if (order.changed) {
      await activity(req, 'order.status_changed', {
        entityType: 'order',
        entityId: order.id,
        meta: { from: before.status, to: target, note: req.body.note || null },
      })
      if (target === 'SHIPPED') notifyShipped(req, order.id)
    }
    res.json(presentOrder(order))
  } catch (err) {
    next(err)
  }
}

// ── Envíos ──────────────────────────────────────────
// Con «Pedidos» o «Preparar pedidos»: despachar con guía, agregar novedades y
// consultar Envia. Las transportadoras y las integraciones las configura el admin.

const notifyShipped = (req, orderId) => {
  Promise.resolve()
    .then(() => sendOrderShipped(orderId))
    .catch((err) => req.log?.error({ err, orderId }, 'email.order_shipped_failed'))
}

export const shippingOverview = async (req, res, next) => {
  try {
    res.json({
      carriers: await Shipping.listCarriers({ activeOnly: true }),
      integrations: { envia: { configured: isEnviaConfigured() } },
    })
  } catch (err) {
    next(err)
  }
}

export const shippingBoard = async (req, res, next) => {
  try {
    // «Preparar pedidos» no ve los entregados (igual que en la lista de pedidos).
    if (prepareOnly(req) && req.query.view === 'delivered')
      throw httpError(403, 'No tienes acceso a los pedidos entregados.')
    const result = await Shipping.listShipmentBoard(req.query)
    if (prepareOnly(req)) delete result.counts.delivered
    res.json(result)
  } catch (err) {
    next(err)
  }
}

export const setShipment = async (req, res, next) => {
  try {
    await loadVisibleOrder(req)
    const { order, shippedNow } = await Shipping.setShipment(req.params.id, req.body, { userId: req.user.id })
    await activity(req, 'shipment.updated', {
      entityType: 'order',
      entityId: order.id,
      meta: { carrier: order.carrierCode, trackingNumber: order.trackingNumber, shipped: shippedNow },
    })
    if (shippedNow) notifyShipped(req, order.id)
    res.json(presentOrder(order))
  } catch (err) {
    next(err)
  }
}

export const addShipmentEvent = async (req, res, next) => {
  try {
    // Marcar «Entregado» cierra el pedido: sólo con el permiso «Pedidos».
    if (req.body.status === 'DELIVERED' && !has(req, P.ORDERS_MANAGE)) {
      throw httpError(403, 'Marcar un envío como entregado requiere el permiso «Pedidos». Pídeselo al administrador.')
    }
    await loadVisibleOrder(req)
    const { order, shippedNow } = await Shipping.addShipmentEvent(req.params.id, req.body, { userId: req.user.id })
    await activity(req, 'shipment.event_added', {
      entityType: 'order',
      entityId: order.id,
      meta: { status: req.body.status, location: req.body.location || null },
    })
    if (shippedNow) notifyShipped(req, order.id)
    res.json(presentOrder(order))
  } catch (err) {
    next(err)
  }
}

export const syncShipment = async (req, res, next) => {
  try {
    await loadVisibleOrder(req)
    const result = await Shipping.syncShipment(req.params.id)
    if (result.shippedNow) notifyShipped(req, req.params.id)
    res.json(result)
  } catch (err) {
    next(err)
  }
}

// ── Productos ───────────────────────────────────────

export const listProducts = async (req, res, next) => {
  try {
    res.json(await AdminProducts.listProducts(req.query))
  } catch (err) {
    next(err)
  }
}

export const getProduct = async (req, res, next) => {
  try {
    res.json(await AdminProducts.getProductById(req.params.id))
  } catch (err) {
    next(err)
  }
}

export const updateStock = async (req, res, next) => {
  try {
    const result = await Staff.updateStock(req.params.id, req.body)
    await activity(req, 'stock.updated', {
      entityType: 'product',
      entityId: req.params.id,
      meta: { name: result.name },
    })
    res.json(await AdminProducts.getProductById(req.params.id))
  } catch (err) {
    next(err)
  }
}

// El equipo nunca fija ni cambia el costo del producto.
const withoutCost = (body) => {
  const { costPrice, ...rest } = body || {}
  return rest
}

export const createProduct = async (req, res, next) => {
  try {
    const product = await AdminProducts.createProduct(withoutCost(req.body), req.files)
    await activity(req, 'product.created', {
      entityType: 'product',
      entityId: product.id,
      meta: { name: product.name },
    })
    res.status(201).json(product)
  } catch (err) {
    next(err)
  }
}

export const updateProduct = async (req, res, next) => {
  try {
    const product = await AdminProducts.updateProduct(req.params.id, withoutCost(req.body), req.files)
    await activity(req, 'product.updated', {
      entityType: 'product',
      entityId: req.params.id,
      meta: { name: product.name },
    })
    res.json(product)
  } catch (err) {
    next(err)
  }
}

export const addProductImages = async (req, res, next) => {
  try {
    const product = await AdminProducts.addProductImages(req.params.id, req.body, req.files)
    await activity(req, 'product.images_changed', { entityType: 'product', entityId: req.params.id })
    res.json(product)
  } catch (err) {
    next(err)
  }
}

export const deleteProductImage = async (req, res, next) => {
  try {
    const result = await AdminProducts.deleteProductImage(req.params.id, req.params.imageId)
    await activity(req, 'product.images_changed', { entityType: 'product', entityId: req.params.id })
    res.json(result)
  } catch (err) {
    next(err)
  }
}

export const setMainImage = async (req, res, next) => {
  try {
    const product = await AdminProducts.setMainImage(req.params.id, req.params.imageId)
    await activity(req, 'product.images_changed', { entityType: 'product', entityId: req.params.id })
    res.json(product)
  } catch (err) {
    next(err)
  }
}

export const upsertVariants = async (req, res, next) => {
  try {
    const product = await AdminProducts.upsertVariants(req.params.id, req.body.variants)
    await activity(req, 'product.variants_updated', { entityType: 'product', entityId: req.params.id })
    res.json(product)
  } catch (err) {
    next(err)
  }
}

// Tasa de IVA para la vista previa del precio en el formulario de productos.
export const taxRate = async (req, res, next) => {
  try {
    res.json({ rate: await getCurrentRate() })
  } catch (err) {
    next(err)
  }
}

// ── Mensajes ────────────────────────────────────────

export const listMessages = async (req, res, next) => {
  try {
    const { page, limit, isRead } = req.query
    res.json(
      await Contact.getContactMessages({
        page: Number(page) || 1,
        limit: Math.min(Number(limit) || 20, 50),
        isRead: isRead === undefined ? undefined : isRead === 'true',
      }),
    )
  } catch (err) {
    next(err)
  }
}

export const markMessageRead = async (req, res, next) => {
  try {
    const isRead = req.body?.isRead !== false
    const msg = await Contact.markContactMessageRead(req.params.id, isRead)
    if (isRead) await activity(req, 'message.read', { entityType: 'message', entityId: req.params.id })
    res.json(msg)
  } catch (err) {
    next(err)
  }
}

// ── Cupones ─────────────────────────────────────────

export const listCoupons = async (req, res, next) => {
  try {
    res.json(await AdminService.getCoupons())
  } catch (err) {
    next(err)
  }
}

export const createCoupon = async (req, res, next) => {
  try {
    const coupon = await AdminService.createCoupon(req.body)
    await activity(req, 'coupon.created', { entityType: 'coupon', entityId: coupon.id, meta: { code: coupon.code } })
    res.status(201).json(coupon)
  } catch (err) {
    next(err)
  }
}

// ── Ventas (sin ganancias) ──────────────────────────

export const salesSummary = async (req, res, next) => {
  try {
    const [overview, week] = await Promise.all([Dashboard.getOverview(), Dashboard.getSalesSeries({ range: '7d' })])
    const weekRevenue = week.series.reduce((s, d) => s + d.revenue, 0)
    const weekOrders = week.series.reduce((s, d) => s + d.orders, 0)
    res.json({
      todayOrders: overview.todayOrders,
      todayRevenue: overview.todayRevenue,
      weekOrders,
      weekRevenue,
      series: week.series,
    })
  } catch (err) {
    next(err)
  }
}

// ── Colaboradores (supervisor) ──────────────────────

export const listTeam = async (req, res, next) => {
  try {
    res.json(await Staff.listTeamForSupervisor())
  } catch (err) {
    next(err)
  }
}

export const getTeamMember = async (req, res, next) => {
  try {
    res.json(await Staff.getCollaboratorActivity(req.params.id))
  } catch (err) {
    next(err)
  }
}
