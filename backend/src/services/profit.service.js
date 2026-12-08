import { prisma } from '../config/prisma.js'
// Pesos enteros (COP), igual que pricing.service.
const roundMoney = (n) => Math.round(n)

// Estados en los que la orden cuenta como venta (igual que el dashboard).
export const PAID_STATUSES = ['CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED']

// Pasarelas que no cobran comisión (el dinero llega directo a la cuenta).
const NO_FEE_PROVIDERS = ['BANK_TRANSFER']

const num = (v) => (v === null || v === undefined ? null : Number(v))

/**
 * Ganancia de una orden:
 *   ganancia = total cobrado − comisión de la pasarela − envío − costo de las prendas
 *
 * El envío se resta completo (se asume que lo cobrado se le paga a la
 * transportadora). Las retenciones (fuente, ICA) se informan aparte: son
 * anticipos de impuestos que se descuentan en la declaración, no un costo.
 *
 * `order` debe traer items (con unitCost y quantity) y payment (con los
 * campos de comisión). El cliente de Prisma los oculta por defecto
 * (INTERNAL_FIELDS en config/prisma.js): pedirlos con select u omit: false.
 */
export const computeOrderProfit = (order) => {
  const total = Number(order.total)
  const shipping = Number(order.shipping || 0)
  const items = order.items || []

  let cost = 0
  let itemsWithoutCost = 0
  for (const item of items) {
    const unitCost = num(item.unitCost)
    if (unitCost === null) {
      itemsWithoutCost += 1
      continue
    }
    cost += unitCost * item.quantity
  }

  const payment = order.payment || null
  const provider = payment?.provider || order.paymentProvider || null
  let fee = num(payment?.providerFee)
  if (fee === null && NO_FEE_PROVIDERS.includes(provider)) fee = 0
  const taxWithheld = num(payment?.taxWithheld)

  const netProfit = roundMoney(total - (fee ?? 0) - shipping - cost)

  return {
    total,
    fee,                       // null = la pasarela no informó la comisión
    taxWithheld,               // null = no informado
    netReceived: num(payment?.netReceived),
    shipping,
    cost: roundMoney(cost),
    itemsWithoutCost,          // > 0 → la ganancia está sobreestimada
    feeKnown: fee !== null,
    netProfit,
    margin: total > 0 ? Math.round((netProfit / total) * 1000) / 10 : 0, // % con 1 decimal
  }
}

const RANGE_DAYS = { '7d': 7, '30d': 30, '90d': 90, '12m': 365 }

/**
 * Resumen de ganancia de las órdenes pagadas en el rango (por fecha de pago).
 */
export const getProfitSummary = async ({ range = '30d' } = {}) => {
  const days = RANGE_DAYS[range] || 30
  const start = new Date(Date.now() - days * 24 * 60 * 60 * 1000)

  const orders = await prisma.order.findMany({
    where: { status: { in: PAID_STATUSES }, paidAt: { gte: start } },
    select: {
      id: true, total: true, shipping: true, paymentProvider: true,
      items: { select: { quantity: true, unitCost: true } },
      payment: { select: { provider: true, providerFee: true, taxWithheld: true, netReceived: true } },
    },
  })

  const summary = {
    range,
    orders: orders.length,
    sales: 0,
    fees: 0,
    taxWithheld: 0,
    shipping: 0,
    cost: 0,
    netProfit: 0,
    ordersWithoutCost: 0,
    ordersWithoutFee: 0,
  }
  for (const order of orders) {
    const p = computeOrderProfit(order)
    summary.sales += p.total
    summary.fees += p.fee ?? 0
    summary.taxWithheld += p.taxWithheld ?? 0
    summary.shipping += p.shipping
    summary.cost += p.cost
    summary.netProfit += p.netProfit
    if (p.itemsWithoutCost > 0) summary.ordersWithoutCost += 1
    if (!p.feeKnown) summary.ordersWithoutFee += 1
  }
  for (const k of ['sales', 'fees', 'taxWithheld', 'shipping', 'cost', 'netProfit']) {
    summary[k] = roundMoney(summary[k])
  }
  summary.margin = summary.sales > 0 ? Math.round((summary.netProfit / summary.sales) * 1000) / 10 : 0
  return summary
}
