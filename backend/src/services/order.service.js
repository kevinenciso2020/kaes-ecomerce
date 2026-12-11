import { prisma } from '../config/prisma.js'
import { CUSTOMER_TRACKING_INCLUDE, withCustomerTracking } from './shipping.service.js'
import { buildQuote } from './pricing.service.js'
import { computeNitDv } from './einvoice/nit.js'
import { divipolaCodes } from './einvoice/divipola.js'
import { signGuestToken, withGuestCustomer } from './guest.service.js'

export const PRIVACY_POLICY_VERSION = process.env.PRIVACY_POLICY_VERSION || '2026-09-21'

const badRequest = (message, extra = {}) => Object.assign(new Error(message), { status: 400, ...extra })

/** Resumen del checkout calculado por el servidor (no crea nada). */
export const quoteOrder = async ({ items, couponCode }, customer = null) =>
  buildQuote({ items, couponCode, customer }, { strictCoupon: false })

/** Datos del adquiriente para la factura electrónica (null = consumidor final). */
export const buyerSnapshot = (buyer) => {
  if (!buyer || !buyer.docType || !buyer.docNumber) return {}
  const docNumber = String(buyer.docNumber).trim()
  const isNit = buyer.docType === '31'
  return {
    buyerDocType: buyer.docType,
    buyerDocNumber: docNumber,
    buyerDv: isNit ? computeNitDv(docNumber) : null,
    buyerName: String(buyer.name).trim().slice(0, 450),
    buyerPersonType: buyer.personType || (isNit ? '1' : '2'),
  }
}

const orderItemsCreate = (quote) =>
  quote.items.map((i) => ({
    productId: i.productId,
    variantId: i.variantId,
    quantity: i.quantity,
    price: i.unitPrice,
    size: i.size,
    color: i.color,
    taxRate: i.taxRate,
    unitCost: i.unitCost ?? null,
    variantSnapshot: i.variantId ? { sku: i.sku, colorHex: i.colorHex, basePrice: i.basePrice } : undefined,
  }))

export const createOrder = async (
  userId,
  { items, couponCode, shippingAddressId, notes, address, acceptTerms, buyer },
) => {
  if (acceptTerms !== true && acceptTerms !== 'true') {
    throw badRequest('Debes aceptar los términos y la política de tratamiento de datos', { code: 'TERMS_REQUIRED' })
  }

  // Precios, descuentos, cupón, envío y stock calculados SIEMPRE desde la BD.
  // El correo se lee de la BD: el de primera compra se valida por cuenta y por correo.
  const account = couponCode ? await prisma.user.findUnique({ where: { id: userId }, select: { email: true } }) : null
  const quote = await buildQuote(
    { items, couponCode, customer: { userId, email: account?.email } },
    { strictCoupon: true, includeCost: true },
  )

  if (!shippingAddressId && !address) {
    throw badRequest('La dirección de envío es requerida')
  }

  if (shippingAddressId) {
    const owned = await prisma.address.findFirst({ where: { id: shippingAddressId, userId }, select: { id: true } })
    if (!owned) throw badRequest('Dirección de envío no válida')
  }

  const now = new Date()

  return prisma.$transaction(async (tx) => {
    let finalShippingAddressId = shippingAddressId

    if (!finalShippingAddressId) {
      const departamento = (address.departamento || address.department || '').trim()
      const municipio = (address.municipio || address.city || '').trim()
      const newAddress = await tx.address.create({
        data: {
          userId,
          label: address.label || 'Casa',
          street: address.street,
          // city/department son obsoletas: ya no se escriben (se borrarán).
          departamento,
          municipio,
          ...divipolaCodes(departamento, municipio),
          zipCode: address.zipCode || null,
          fullName: address.fullName || null,
          phone: address.phone || null,
        },
      })
      finalShippingAddressId = newAddress.id
    }

    // Registro de la autorización Habeas Data si el usuario aún no la tenía.
    await tx.user.updateMany({
      where: { id: userId, privacyAcceptedAt: null },
      data: { privacyAcceptedAt: now, privacyPolicyVersion: PRIVACY_POLICY_VERSION },
    })

    // El carrito NO se vacía aquí: se vacía cuando el pago es aprobado, así
    // el cliente no pierde su carrito si el pago falla.
    return tx.order.create({
      data: {
        userId,
        subtotal: quote.subtotal,
        discount: quote.discount,
        shipping: quote.shipping,
        total: quote.total,
        couponCode: quote.coupon?.code ?? null,
        shippingAddressId: finalShippingAddressId,
        notes: notes || null,
        termsAcceptedAt: now,
        ...buyerSnapshot(buyer),
        items: { create: orderItemsCreate(quote) },
        statusLogs: {
          create: { toStatus: 'PENDING', changedById: userId, note: 'Orden creada' },
        },
      },
      include: { items: { include: { product: true } } },
    })
  })
}

/**
 * Compra como invitado: UNA sola escritura (la orden). No crea usuario ni
 * dirección; contacto y envío se guardan en la propia orden. Devuelve la orden
 * y el token con el que el invitado accede luego a ese pedido.
 */
export const createGuestOrder = async ({ items, couponCode, notes, contact, address, acceptTerms, buyer }) => {
  if (acceptTerms !== true && acceptTerms !== 'true') {
    throw badRequest('Debes aceptar los términos y la política de tratamiento de datos', { code: 'TERMS_REQUIRED' })
  }
  if (!address) throw badRequest('La dirección de envío es requerida')

  const quote = await buildQuote(
    { items, couponCode, customer: { email: contact?.email } },
    { strictCoupon: true, includeCost: true },
  )
  const departamento = (address.departamento || address.department || '').trim()
  const municipio = (address.municipio || address.city || '').trim()
  const fullName = String(address.fullName || contact.name || '').trim()
  const phone = String(address.phone || contact.phone || '').trim()

  const order = await prisma.order.create({
    data: {
      userId: null,
      guestEmail: String(contact.email).trim().toLowerCase(),
      guestName: fullName.slice(0, 200),
      guestPhone: phone.slice(0, 30),
      guestShipping: {
        fullName,
        phone,
        street: String(address.street).trim(),
        departamento,
        municipio,
        ...divipolaCodes(departamento, municipio),
        zipCode: address.zipCode ? String(address.zipCode).trim() : null,
      },
      subtotal: quote.subtotal,
      discount: quote.discount,
      shipping: quote.shipping,
      total: quote.total,
      couponCode: quote.coupon?.code ?? null,
      notes: notes || null,
      termsAcceptedAt: new Date(),
      ...buyerSnapshot(buyer),
      items: { create: orderItemsCreate(quote) },
      statusLogs: { create: { toStatus: 'PENDING', changedById: null, note: 'Orden creada (invitado)' } },
    },
    include: { items: { include: { product: true } } },
  })

  return { order: withGuestCustomer(order), guestToken: signGuestToken(order.id) }
}

/** Pedido de un invitado (ya autorizado por su token). Misma forma que getOrderById. */
export const getGuestOrderById = async (orderId) => {
  const order = await prisma.order.findFirst({
    where: { id: orderId, userId: null },
    include: {
      items: { include: { product: { include: { images: true } } } },
      payment: true,
      electronicDocuments: { where: { status: 'ACCEPTED' }, select: { type: true, fullNumber: true } },
      ...CUSTOMER_TRACKING_INCLUDE,
    },
  })
  if (!order) throw Object.assign(new Error('Orden no encontrada'), { status: 404 })
  return withCustomerTracking(withGuestCustomer(order))
}

export const getOrders = async (userId) => {
  return prisma.order.findMany({
    where: { userId },
    include: {
      items: { include: { product: { include: { images: { where: { isMain: true }, take: 1 } } } } },
      payment: true,
    },
    orderBy: { createdAt: 'desc' },
  })
}

export const getOrderById = async (userId, orderId) => {
  const order = await prisma.order.findFirst({
    where: { id: orderId, userId },
    include: {
      items: { include: { product: { include: { images: true } } } },
      payment: true,
      shippingAddress: true,
      // Solo documentos validados por la DIAN (para el botón "Descargar factura").
      electronicDocuments: { where: { status: 'ACCEPTED' }, select: { type: true, fullNumber: true } },
      // Envío: transportadora, guía y novedades (ver shipping.service.js).
      ...CUSTOMER_TRACKING_INCLUDE,
    },
  })

  if (!order) {
    const err = new Error('Orden no encontrada')
    err.status = 404
    throw err
  }

  return withCustomerTracking(order)
}
