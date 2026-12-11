import { prisma } from '../config/prisma.js'
import { logger } from '../config/logger.js'

const log = logger.child({ component: 'coupon' })

// Pesos enteros: en COP no se cobran centavos (ver pricing.service.js).
const roundMoney = (n) => Math.round(n)

// Un cupón está vigente si está activo y "ahora" cae dentro de su ventana.
// startsAt/endsAt en NULL significan "sin límite" en ese extremo.
const activeWindowWhere = (now) => ({
  isActive: true,
  AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gte: now } }] }],
})

export const normalizeCouponCode = (code) => (typeof code === 'string' ? code.trim().toUpperCase() : '')

export const computeCouponDiscount = (coupon, subtotal) => {
  const raw = coupon.type === 'PERCENTAGE' ? subtotal * (parseFloat(coupon.value) / 100) : parseFloat(coupon.value)
  return roundMoney(Math.max(0, Math.min(raw, subtotal)))
}

export const FIRST_PURCHASE_ERROR = 'Este cupón es solo para tu primera compra'

/**
 * ¿La cuenta o el correo ya tienen una compra pagada? Cuenta los pedidos con
 * `paidAt` (aunque después se hayan cancelado o reembolsado: ya usaron su
 * primera compra) hechos con la cuenta, como invitado con ese correo, o por
 * una cuenta con ese correo.
 */
export const hasPaidPurchase = async ({ userId, email } = {}, db = prisma) => {
  const mail = typeof email === 'string' ? email.trim().toLowerCase() : ''
  const who = [
    ...(userId ? [{ userId }] : []),
    ...(mail
      ? [
          { guestEmail: { equals: mail, mode: 'insensitive' } },
          { user: { email: { equals: mail, mode: 'insensitive' } } },
        ]
      : []),
  ]
  if (who.length === 0) return false
  const order = await db.order.findFirst({ where: { paidAt: { not: null }, OR: who }, select: { id: true } })
  return Boolean(order)
}

/**
 * Valida un cupón contra un subtotal. Nunca lanza por reglas de negocio:
 * devuelve { valid: false, error } para que el llamador decida.
 *
 * `customer` ({ userId, email }) sirve para los cupones de primera compra. Sin
 * él (cotización anónima) el cupón se acepta y queda marcado
 * `firstPurchaseOnly`: la comprobación definitiva es al crear la orden.
 */
export const validateCoupon = async (code, subtotal = 0, db = prisma, customer = null) => {
  const normalized = normalizeCouponCode(code)
  if (!normalized) {
    return { valid: false, error: 'Código de cupón requerido' }
  }

  const coupon = await db.coupon.findFirst({
    where: { code: normalized, ...activeWindowWhere(new Date()) },
  })

  if (!coupon) {
    return { valid: false, error: 'Cupón no válido o expirado', message: 'El código de cupón no existe o ha expirado' }
  }

  if (coupon.maxUses && coupon.usedCount >= coupon.maxUses) {
    return {
      valid: false,
      error: 'Cupón alcanzado en límite de usos',
      message: 'Este cupón ya alcanzó su límite de usos',
    }
  }

  if (coupon.firstPurchaseOnly && customer && (await hasPaidPurchase(customer, db))) {
    return { valid: false, error: FIRST_PURCHASE_ERROR, message: 'Ya hiciste una compra con esta cuenta o este correo' }
  }

  if (coupon.minPurchase && subtotal < parseFloat(coupon.minPurchase)) {
    const min = Number(coupon.minPurchase).toLocaleString('es-CO')
    return {
      valid: false,
      error: `Compra mínima de $${min} para aplicar este cupón`,
      message: `Compra mínima de $${min} para usar este cupón`,
    }
  }

  return {
    valid: true,
    coupon: {
      code: coupon.code,
      type: coupon.type,
      value: coupon.value,
      firstPurchaseOnly: Boolean(coupon.firstPurchaseOnly),
      discount: computeCouponDiscount(coupon, subtotal),
    },
  }
}

/**
 * Registra un uso del cupón. Se llama cuando el pago es APROBADO (no al crear
 * la orden), dentro de la transacción de confirmación. El UPDATE es
 * condicional para no pasar de maxUses bajo concurrencia.
 */
export const consumeCoupon = async (tx, code) => {
  const normalized = normalizeCouponCode(code)
  if (!normalized) return false
  const affected = await tx.$executeRaw`
    UPDATE "coupons"
       SET "usedCount" = "usedCount" + 1
     WHERE "code" = ${normalized}
       AND ("maxUses" IS NULL OR "usedCount" < "maxUses")
  `
  if (affected !== 1) {
    // El cliente ya pagó con el descuento: se respeta, pero queda registro.
    log.warn({ code: normalized }, 'coupon.consume_over_limit')
    return false
  }
  return true
}
