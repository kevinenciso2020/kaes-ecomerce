import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../src/config/prisma.js', () => ({
  prisma: {
    category: { findMany: vi.fn() },
    shippingCarrier: { findMany: vi.fn() },
  },
}))

import request from 'supertest'
import app from '../../src/app.js'
import { prisma } from '../../src/config/prisma.js'

beforeEach(() => {
  vi.resetAllMocks()
})

describe('GET /products/categories (público)', () => {
  it('devuelve productCount con los productos activos visibles y sin _count', async () => {
    prisma.category.findMany.mockResolvedValue([
      { id: 'c1', name: 'Camisetas', slug: 'camisetas', _count: { products: 3 } },
      { id: 'c2', name: 'Shorts', slug: 'shorts', _count: { products: 0 } },
    ])
    const res = await request(app).get('/api/v1/products/categories')
    expect(res.status).toBe(200)
    expect(res.body).toEqual([
      { id: 'c1', name: 'Camisetas', slug: 'camisetas', productCount: 3 },
      { id: 'c2', name: 'Shorts', slug: 'shorts', productCount: 0 },
    ])
    // Solo cuenta productos activos y no los gemelos Premium ocultos
    const args = prisma.category.findMany.mock.calls[0][0]
    expect(args.include._count.select.products.where).toEqual({ isActive: true, qualityParentId: null })
  })
})

describe('GET /settings/carriers (público)', () => {
  it('devuelve solo código y nombre de las transportadoras activas', async () => {
    prisma.shippingCarrier.findMany.mockResolvedValue([
      {
        code: 'servientrega',
        name: 'Servientrega',
        isActive: true,
        enviaCode: 'serviEntrega',
        trackingUrl: 'x',
        sortOrder: 1,
      },
    ])
    const res = await request(app).get('/api/v1/settings/carriers')
    expect(res.status).toBe(200)
    expect(res.body).toEqual([{ code: 'servientrega', name: 'Servientrega' }])
    expect(prisma.shippingCarrier.findMany.mock.calls[0][0].where).toEqual({ isActive: true })
    expect(res.headers['cache-control']).toContain('max-age=60')
  })
})
