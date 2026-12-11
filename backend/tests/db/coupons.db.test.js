import { describe, it, expect, beforeEach, afterAll } from 'vitest'

const { prisma } = await import('../../src/config/prisma.js')
const { validateCoupon, FIRST_PURCHASE_ERROR } = await import('../../src/services/coupon.service.js')

beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE "order_items", "orders", "users", "coupons" CASCADE')
  await prisma.coupon.create({ data: { code: 'TRINITY', type: 'PERCENTAGE', value: 10, firstPurchaseOnly: true } })
})

afterAll(async () => {
  await prisma.$disconnect()
})

const user = (email) => prisma.user.create({ data: { email, password: 'x', name: 'Cliente', emailVerified: true } })
const order = (data) => prisma.order.create({ data: { status: 'PENDING', subtotal: 100000, total: 100000, ...data } })

describe('cupón de primera compra (Postgres real)', () => {
  it('vale para una cuenta o un correo sin compras pagadas, aunque tenga pedidos sin pagar', async () => {
    const u = await user('nueva@test.co')
    await order({ userId: u.id })
    const r = await validateCoupon('trinity', 100000, prisma, { userId: u.id, email: u.email })
    expect(r.valid).toBe(true)
    expect(r.coupon).toMatchObject({ discount: 10000, firstPurchaseOnly: true })
  })

  it('no vale si la cuenta ya pagó un pedido (aunque luego se haya cancelado)', async () => {
    const u = await user('ya@test.co')
    await order({ userId: u.id, status: 'CANCELLED', paidAt: new Date() })
    const r = await validateCoupon('TRINITY', 100000, prisma, { userId: u.id })
    expect(r).toMatchObject({ valid: false, error: FIRST_PURCHASE_ERROR })
  })

  it('no vale para un invitado cuyo correo ya compró como invitado o con cuenta (sin importar mayúsculas)', async () => {
    await order({ guestEmail: 'invitado@test.co', status: 'DELIVERED', paidAt: new Date() })
    expect((await validateCoupon('TRINITY', 100000, prisma, { email: 'Invitado@Test.co' })).valid).toBe(false)

    const u = await user('Cuenta@Test.co')
    await order({ userId: u.id, status: 'CONFIRMED', paidAt: new Date() })
    expect((await validateCoupon('TRINITY', 100000, prisma, { email: 'cuenta@test.co' })).valid).toBe(false)
  })

  it('una cuenta nueva no lo usa si su correo ya compró como invitado', async () => {
    await order({ guestEmail: 'repite@test.co', status: 'CONFIRMED', paidAt: new Date() })
    const u = await user('repite@test.co')
    expect((await validateCoupon('TRINITY', 100000, prisma, { userId: u.id, email: u.email })).valid).toBe(false)
  })

  it('los cupones normales no miran el historial', async () => {
    await prisma.coupon.create({ data: { code: 'NORMAL', type: 'FIXED', value: 5000 } })
    const u = await user('frecuente@test.co')
    await order({ userId: u.id, status: 'DELIVERED', paidAt: new Date() })
    expect((await validateCoupon('NORMAL', 100000, prisma, { userId: u.id, email: u.email })).valid).toBe(true)
  })
})
