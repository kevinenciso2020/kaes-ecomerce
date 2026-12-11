import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'

vi.mock('../../src/services/email.service.js', () => ({
  sendOrderConfirmation: vi.fn().mockResolvedValue(true),
  sendOrderCancelled: vi.fn().mockResolvedValue(true),
}))

const { prisma } = await import('../../src/config/prisma.js')
const { createOrder, createGuestOrder, quoteOrder } = await import('../../src/services/order.service.js')
const { processPaymentUpdate, PAY } = await import('../../src/services/payment.service.js')
const { getOrderById } = await import('../../src/services/admin-orders.service.js')
const { getProfitSummary } = await import('../../src/services/profit.service.js')

const TABLES = [
  'payment_events',
  'payments',
  'order_status_logs',
  'order_items',
  'orders',
  'cart_items',
  'addresses',
  'refresh_tokens',
  'product_variants',
  'product_images',
  'products',
  'categories',
  'users',
]

beforeEach(async () => {
  await prisma.$executeRawUnsafe(`TRUNCATE ${TABLES.map((t) => `"${t}"`).join(', ')} CASCADE`)
  delete process.env.SHIPPING_FLAT_RATE
  delete process.env.FREE_SHIPPING_FROM
})

afterAll(async () => {
  await prisma.$disconnect()
})

let seq = 0
const makeUser = () =>
  prisma.user.create({ data: { email: `g${++seq}@test.co`, password: 'x', name: 'Cliente', emailVerified: true } })

const makeProduct = async ({ price = 100000, stock = 10, costPrice } = {}) => {
  const category = await prisma.category.upsert({
    where: { slug: 'camisetas' },
    update: {},
    create: { name: 'Camisetas', slug: 'camisetas' },
  })
  return prisma.product.create({
    data: {
      name: `Prenda ${++seq}`,
      slug: `prenda-${seq}`,
      description: '',
      price,
      basePrice: price,
      taxRate: 0,
      stock,
      categoryId: category.id,
      costPrice,
    },
  })
}

const address = {
  fullName: 'Ana Pérez',
  phone: '3001234567',
  street: 'Calle 1 # 2-3',
  departamento: 'Antioquia',
  municipio: 'Medellín',
}

describe('Campos internos (costo y comisión) ocultos por defecto', () => {
  it('las consultas normales y los include anidados NO devuelven costPrice ni unitCost', async () => {
    const product = await makeProduct({ costPrice: 40000 })

    const plain = await prisma.product.findUnique({ where: { id: product.id } })
    expect(plain).not.toHaveProperty('costPrice')
    expect(product).not.toHaveProperty('costPrice') // ni el resultado del create

    const user = await makeUser()
    const created = await createOrder(user.id, {
      items: [{ productId: product.id, quantity: 1 }],
      address,
      acceptTerms: true,
    })
    expect(created.items[0]).not.toHaveProperty('unitCost')
    expect(created.items[0].product).not.toHaveProperty('costPrice')

    const quote = await quoteOrder({ items: [{ productId: product.id, quantity: 1 }] })
    expect(quote.items[0]).not.toHaveProperty('unitCost')

    // Pero sí quedó guardado: se lee pidiéndolo explícitamente.
    const item = await prisma.orderItem.findFirst({ where: { orderId: created.id }, select: { unitCost: true } })
    expect(Number(item.unitCost)).toBe(40000)
  })

  it('invitado: el pedido guarda el costo de la prenda al comprar', async () => {
    const product = await makeProduct({ costPrice: 25000 })
    const { order } = await createGuestOrder({
      items: [{ productId: product.id, quantity: 2 }],
      address,
      contact: { email: 'ana@test.co', name: 'Ana', phone: '3001234567' },
      acceptTerms: true,
    })
    expect(order.items[0]).not.toHaveProperty('unitCost')
    const item = await prisma.orderItem.findFirst({ where: { orderId: order.id }, select: { unitCost: true } })
    expect(Number(item.unitCost)).toBe(25000)
  })
})

describe('Ganancia neta', () => {
  it('guarda la comisión de MercadoPago y calcula la ganancia del pedido y del período', async () => {
    process.env.SHIPPING_FLAT_RATE = '10000'
    process.env.FREE_SHIPPING_FROM = '999999999'
    const conCosto = await makeProduct({ price: 100000, costPrice: 40000 })
    const sinCosto = await makeProduct({ price: 50000 })
    const user = await makeUser()
    const created = await createOrder(user.id, {
      items: [
        { productId: conCosto.id, quantity: 2 },
        { productId: sinCosto.id, quantity: 1 },
      ],
      address,
      acceptTerms: true,
    })
    expect(Number(created.total)).toBe(260000) // 200.000 + 50.000 + 10.000 de envío

    await processPaymentUpdate({
      provider: 'MERCADOPAGO',
      orderId: created.id,
      providerPaymentId: 'mp-1',
      status: PAY.APPROVED,
      amount: 260000,
      fees: { providerFee: 11131.82, taxWithheld: 4976.4, netReceived: 243891.78 },
    })

    const payment = await prisma.payment.findUnique({
      where: { orderId: created.id },
      select: { providerFee: true, taxWithheld: true, netReceived: true },
    })
    expect(Number(payment.providerFee)).toBe(11131.82)

    const detail = await getOrderById(created.id)
    expect(detail.profit).toMatchObject({
      total: 260000,
      fee: 11131.82,
      taxWithheld: 4976.4,
      shipping: 10000,
      cost: 80000,
      itemsWithoutCost: 1,
      feeKnown: true,
      netProfit: 158868, // 260.000 − 11.131,82 − 10.000 − 80.000, en pesos enteros
    })

    const summary = await getProfitSummary({ range: '30d' })
    expect(summary).toMatchObject({
      orders: 1,
      sales: 260000,
      fees: 11132,
      shipping: 10000,
      cost: 80000,
      netProfit: 158868,
      ordersWithoutCost: 1,
      ordersWithoutFee: 0,
    })
  })

  it('el resumen no cuenta pedidos sin pagar ni cancelados', async () => {
    const product = await makeProduct({ costPrice: 10000 })
    const user = await makeUser()
    await createOrder(user.id, { items: [{ productId: product.id, quantity: 1 }], address, acceptTerms: true })
    const summary = await getProfitSummary({ range: '30d' })
    expect(summary).toMatchObject({ orders: 0, sales: 0, netProfit: 0 })
  })
})
