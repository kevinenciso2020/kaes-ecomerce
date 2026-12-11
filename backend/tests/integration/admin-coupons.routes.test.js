import { describe, it, expect, vi, beforeEach } from 'vitest'
import jwt from 'jsonwebtoken'

vi.mock('../../src/config/prisma.js', () => ({
  prisma: { user: { findFirst: vi.fn() }, coupon: { create: vi.fn(), update: vi.fn() } },
}))

import request from 'supertest'
import app from '../../src/app.js'
import { prisma } from '../../src/config/prisma.js'

const token = jwt.sign({ id: 'a1', email: 'a@a.co', role: 'SUPER_ADMIN' }, process.env.JWT_SECRET, { expiresIn: '15m' })
const post = (body) => request(app).post('/api/v1/admin/coupons').set('Authorization', `Bearer ${token}`).send(body)
const base = { code: 'TRINITY', type: 'PERCENTAGE', value: '10' }

beforeEach(() => {
  vi.resetAllMocks()
  prisma.user.findFirst.mockResolvedValue({ id: 'a1', role: 'SUPER_ADMIN', isActive: true })
  prisma.coupon.create.mockImplementation(({ data }) => Promise.resolve({ id: 'c1', ...data }))
})

describe('POST /admin/coupons', () => {
  it('usos máximos gigantes → 400 con mensaje claro (antes era 500)', async () => {
    const res = await post({ ...base, maxUses: '10000000000000000' })
    expect(res.status).toBe(400)
    expect(res.body.errors[0]).toMatchObject({ field: 'maxUses' })
    expect(res.body.errors[0].message).toMatch(/vacío para usos ilimitados/)
    expect(prisma.coupon.create).not.toHaveBeenCalled()
  })

  it('los campos opcionales vacíos (null) se aceptan y quedan sin límite', async () => {
    const res = await post({
      ...base,
      minPurchase: null,
      maxUses: null,
      startsAt: null,
      endsAt: '2027-12-31',
      firstPurchaseOnly: true,
    })
    expect(res.status).toBe(201)
    expect(prisma.coupon.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ code: 'TRINITY', maxUses: null, minPurchase: null, firstPurchaseOnly: true }),
    })
  })
})

describe('vigencia en hora de Colombia', () => {
  it('una fecha sin hora vale el día completo en Colombia (inicio 00:00, fin 23:59:59)', async () => {
    const res = await post({ ...base, startsAt: '2026-12-09', endsAt: '2027-12-31' })
    expect(res.status).toBe(201)
    const { data } = prisma.coupon.create.mock.calls[0][0]
    expect(data.startsAt.toISOString()).toBe('2026-12-09T05:00:00.000Z')
    expect(data.endsAt.toISOString()).toBe('2028-01-01T04:59:59.999Z')
  })

  it('una fecha con hora se respeta tal cual', async () => {
    await post({ ...base, endsAt: '2027-12-31T23:59:59-05:00' })
    expect(prisma.coupon.create.mock.calls[0][0].data.endsAt.toISOString()).toBe('2028-01-01T04:59:59.000Z')
  })
})
