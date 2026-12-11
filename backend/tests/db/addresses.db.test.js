import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'

vi.mock('../../src/services/email.service.js', () => ({
  sendOrderConfirmation: vi.fn().mockResolvedValue(true),
  sendOrderCancelled: vi.fn().mockResolvedValue(true),
}))

const { prisma } = await import('../../src/config/prisma.js')
const { createOrder, createGuestOrder } = await import('../../src/services/order.service.js')
const { buyerFromOrder } = await import('../../src/services/einvoice/einvoice.service.js')
const { backfillDivipolaCodes } = await import('../../src/services/address.service.js')

beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "order_status_logs", "order_items", "orders", "addresses", "products", "categories", "users" CASCADE',
  )
})
afterAll(async () => {
  await prisma.$disconnect()
})

let seq = 0
const makeUser = () =>
  prisma.user.create({ data: { email: `d${++seq}@test.co`, password: 'x', name: 'Cliente', emailVerified: true } })
const makeProduct = async () => {
  const category = await prisma.category.create({ data: { name: `Ropa ${++seq}`, slug: `ropa-${seq}` } })
  return prisma.product.create({
    data: {
      name: `Prenda ${seq}`,
      slug: `prenda-${seq}`,
      description: '',
      price: 50000,
      basePrice: 50000,
      taxRate: 0,
      stock: 5,
      categoryId: category.id,
    },
  })
}
const address = (extra = {}) => ({
  fullName: 'Ana Pérez',
  phone: '3001234567',
  street: 'Calle 10 # 43-20',
  departamento: 'Antioquia',
  municipio: 'Medellín',
  ...extra,
})

describe('direcciones con códigos DIVIPOLA (BD real)', () => {
  it('la dirección nueva guarda los códigos DANE y ya no escribe city/department', async () => {
    const user = await makeUser()
    const product = await makeProduct()
    const order = await createOrder(user.id, {
      items: [{ productId: product.id, quantity: 1 }],
      address: address(),
      acceptTerms: true,
    })
    const saved = await prisma.address.findUnique({ where: { id: order.shippingAddressId } })
    expect(saved).toMatchObject({
      departamento: 'Antioquia',
      municipio: 'Medellín',
      departamentoCode: '05',
      municipioCode: '05001',
      city: null,
      department: null,
    })
  })

  it('un cliente antiguo que manda city/department también queda con códigos', async () => {
    const user = await makeUser()
    const product = await makeProduct()
    const order = await createOrder(user.id, {
      items: [{ productId: product.id, quantity: 1 }],
      address: address({ departamento: undefined, municipio: undefined, department: 'Cundinamarca', city: 'Chía' }),
      acceptTerms: true,
    })
    const saved = await prisma.address.findUnique({ where: { id: order.shippingAddressId } })
    expect(saved).toMatchObject({
      departamento: 'Cundinamarca',
      municipio: 'Chía',
      departamentoCode: '25',
      municipioCode: '25175',
    })
  })

  it('un lugar que no se reconoce no bloquea la compra (códigos null)', async () => {
    const user = await makeUser()
    const product = await makeProduct()
    const order = await createOrder(user.id, {
      items: [{ productId: product.id, quantity: 1 }],
      address: address({ municipio: 'Vereda Sin Nombre' }),
      acceptTerms: true,
    })
    const saved = await prisma.address.findUnique({ where: { id: order.shippingAddressId } })
    expect(saved).toMatchObject({ municipio: 'Vereda Sin Nombre', departamentoCode: null, municipioCode: null })
  })

  it('el pedido de invitado guarda los códigos en guestShipping', async () => {
    const product = await makeProduct()
    const { order } = await createGuestOrder({
      items: [{ productId: product.id, quantity: 1 }],
      contact: { email: 'inv@test.co', name: 'Invitada', phone: '3009998877' },
      address: address(),
      acceptTerms: true,
    })
    const saved = await prisma.order.findUnique({ where: { id: order.id } })
    expect(saved.guestShipping).toMatchObject({
      departamento: 'Antioquia',
      municipio: 'Medellín',
      departamentoCode: '05',
      municipioCode: '05001',
    })
  })

  it('la factura usa los códigos guardados aunque el nombre haya cambiado', async () => {
    const buyer = buyerFromOrder({
      id: 'o1',
      shippingAddress: {
        street: 'Calle 1',
        departamento: 'Antioquia (texto editado)',
        municipio: '???',
        departamentoCode: '05',
        municipioCode: '05001',
      },
    })
    expect(buyer.location).toMatchObject({ departmentCode: '05', cityCode: '05001' })
  })

  it('el mantenimiento completa los códigos de direcciones antiguas, en tandas y una sola vez', async () => {
    const user = await makeUser()
    const old = (municipio, departamento) =>
      prisma.address.create({ data: { userId: user.id, street: 'Calle', departamento, municipio } })
    const med = await old('Medellín', 'Antioquia')
    const chia = await old('Chía', 'Cundinamarca')
    const rara = await old('Vereda Sin Nombre', 'Antioquia')

    const first = await backfillDivipolaCodes({ batch: 2 })
    const second = await backfillDivipolaCodes({ batch: 2 })
    expect(first.checked + second.checked).toBe(3)
    expect(first.resolved + second.resolved).toBe(2)

    const byId = async (a) => prisma.address.findUnique({ where: { id: a.id } })
    expect(await byId(med)).toMatchObject({ departamentoCode: '05', municipioCode: '05001' })
    expect(await byId(chia)).toMatchObject({ departamentoCode: '25', municipioCode: '25175' })
    // La que no se reconoce queda marcada como revisada ('') para no repetirla cada 10 min.
    expect(await byId(rara)).toMatchObject({ departamentoCode: '', municipioCode: '' })

    expect(await backfillDivipolaCodes({ batch: 2 })).toEqual({ checked: 0, resolved: 0 })
  })
})
