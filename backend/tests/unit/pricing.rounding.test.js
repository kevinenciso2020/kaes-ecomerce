import { describe, it, expect, vi } from 'vitest'

vi.mock('../../src/config/prisma.js', () => ({ prisma: {} }))

import { applyProductDiscounts, computeShipping } from '../../src/services/pricing.service.js'

// En Colombia no se cobran centavos y MercadoPago rechaza montos COP con
// decimales: todo precio calculado debe quedar en pesos enteros.
describe('pricing en pesos enteros', () => {
  const pct = (value) => ({ isActive: true, type: 'PERCENTAGE', value })

  it('un descuento porcentual deja el precio en pesos enteros', () => {
    // 49.999 × 0,85 = 42.499,15
    expect(applyProductDiscounts(49999, [pct(15)])).toBe(42499)
  })

  it('redondea al peso más cercano', () => {
    // 45.999 × 0,9 = 41.399,1 ; 45.995 × 0,9 = 41.395,5
    expect(applyProductDiscounts(45999, [pct(10)])).toBe(41399)
    expect(applyProductDiscounts(45995, [pct(10)])).toBe(41396)
  })

  it('el envío configurado con decimales se cobra en pesos enteros', () => {
    const prev = process.env.SHIPPING_FLAT_RATE
    process.env.SHIPPING_FLAT_RATE = '12000.6'
    try {
      expect(computeShipping(1000)).toBe(12001)
    } finally {
      if (prev === undefined) delete process.env.SHIPPING_FLAT_RATE
      else process.env.SHIPPING_FLAT_RATE = prev
    }
  })
})

describe('cupón en pesos enteros', () => {
  it('un cupón porcentual descuenta pesos enteros', async () => {
    const { computeCouponDiscount } = await import('../../src/services/coupon.service.js')
    // 45.995 × 15% = 6.899,25
    expect(computeCouponDiscount({ type: 'PERCENTAGE', value: '15' }, 45995)).toBe(6899)
  })
})
