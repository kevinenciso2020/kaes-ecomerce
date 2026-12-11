import crypto from 'node:crypto'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import jwt from 'jsonwebtoken'

vi.mock('../../src/config/prisma.js', () => ({
  prisma: {
    user: { findFirst: vi.fn() },
    order: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), count: vi.fn() },
    shippingCarrier: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    shipmentEvent: { createMany: vi.fn(), findFirst: vi.fn() },
  },
}))
vi.mock('../../src/services/admin-orders.service.js', async (orig) => ({
  ...(await orig()),
  updateOrderStatus: vi.fn(),
  getOrderById: vi.fn(),
}))
vi.mock('../../src/services/email.service.js', async (orig) => ({
  ...(await orig()),
  sendOrderShipped: vi.fn().mockResolvedValue(true),
}))

import request from 'supertest'
import app from '../../src/app.js'
import { prisma } from '../../src/config/prisma.js'
import { updateOrderStatus, getOrderById } from '../../src/services/admin-orders.service.js'
import { sendOrderShipped } from '../../src/services/email.service.js'

const token = (role = 'ADMIN') =>
  jwt.sign({ id: 'u1', email: 'u@a.com', role }, process.env.JWT_SECRET, { expiresIn: '15m' })
const auth = (req, role) => req.set('Authorization', `Bearer ${token(role)}`)

const inter = {
  code: 'interrapidisimo',
  name: 'Interrapidísimo',
  trackingUrl: 'https://inter.co/r/{guia}',
  isActive: true,
}

beforeEach(() => {
  vi.resetAllMocks()
  prisma.user.findFirst.mockResolvedValue({ id: 'u1' })
  prisma.shippingCarrier.findUnique.mockResolvedValue(inter)
  prisma.order.update.mockResolvedValue({})
  prisma.shipmentEvent.createMany.mockResolvedValue({ count: 1 })
  getOrderById.mockResolvedValue({ id: 'o1', status: 'SHIPPED' })
  updateOrderStatus.mockResolvedValue({ id: 'o1', changed: true })
  sendOrderShipped.mockResolvedValue(true)
})

describe('PUT /admin/orders/:id/shipment', () => {
  const put = (body, role) => auth(request(app).put('/api/v1/admin/orders/o1/shipment'), role).send(body)

  it('asigna la guía, registra "recogido", pasa la orden a SHIPPED y avisa al cliente', async () => {
    prisma.order.findUnique
      .mockResolvedValueOnce({
        id: 'o1',
        status: 'CONFIRMED',
        trackingNumber: null,
        carrierCode: null,
        shipmentStatus: null,
      })
      .mockResolvedValueOnce({ status: 'CONFIRMED', shippedAt: null, deliveredAt: null })
    prisma.shipmentEvent.findFirst.mockResolvedValue({ status: 'PICKED_UP', occurredAt: new Date() })

    const res = await put({ carrierCode: 'interrapidisimo', trackingNumber: 'ab-123' })
    expect(res.status).toBe(200)
    expect(prisma.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'o1' },
        data: expect.objectContaining({
          carrierCode: 'interrapidisimo',
          trackingNumber: 'AB-123',
          shipmentProvider: 'MANUAL',
        }),
      }),
    )
    expect(prisma.shipmentEvent.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ orderId: 'o1', status: 'PICKED_UP', source: 'MANUAL', createdById: 'u1' })],
      skipDuplicates: true,
    })
    expect(updateOrderStatus).toHaveBeenCalledWith('o1', 'SHIPPED', {
      changedById: 'u1',
      note: 'Guía AB-123 (Interrapidísimo)',
    })
    await vi.waitFor(() => expect(sendOrderShipped).toHaveBeenCalledWith('o1'))
  })

  it('no deja asignar guía a un pedido sin pagar', async () => {
    prisma.order.findUnique.mockResolvedValueOnce({ id: 'o1', status: 'PENDING' })
    const res = await put({ carrierCode: 'interrapidisimo', trackingNumber: '123' })
    expect(res.status).toBe(409)
    expect(prisma.order.update).not.toHaveBeenCalled()
  })

  it('exige guía (salvo mensajero propio) y valida el formato', async () => {
    prisma.order.findUnique.mockResolvedValueOnce({ id: 'o1', status: 'CONFIRMED' })
    expect((await put({ carrierCode: 'interrapidisimo' })).status).toBe(400)
    expect((await put({ carrierCode: 'interrapidisimo', trackingNumber: '<script>' })).status).toBe(400)
  })

  it('Envia.com sin configurar → 409', async () => {
    prisma.order.findUnique.mockResolvedValueOnce({ id: 'o1', status: 'CONFIRMED' })
    const res = await put({ carrierCode: 'interrapidisimo', trackingNumber: '123', provider: 'ENVIA' })
    expect(res.status).toBe(409)
    expect(res.body.error).toMatch(/Envia\.com no está configurado/)
  })

  it('un cliente no puede asignar guías', async () => {
    expect((await put({ carrierCode: 'interrapidisimo', trackingNumber: '1' }, 'CUSTOMER')).status).toBe(403)
  })
})

describe('POST /admin/orders/:id/shipment/events', () => {
  it('una novedad "Entregado" cierra la orden como DELIVERED', async () => {
    prisma.order.findUnique
      .mockResolvedValueOnce({ status: 'SHIPPED' })
      .mockResolvedValueOnce({ status: 'SHIPPED', shippedAt: new Date(), deliveredAt: null })
    prisma.shipmentEvent.findFirst.mockResolvedValue({ status: 'DELIVERED', occurredAt: new Date() })

    const res = await auth(request(app).post('/api/v1/admin/orders/o1/shipment/events')).send({
      status: 'DELIVERED',
      description: 'Recibido por portería',
    })
    expect(res.status).toBe(200)
    expect(updateOrderStatus).toHaveBeenCalledWith('o1', 'DELIVERED', expect.objectContaining({ changedById: 'u1' }))
    expect(sendOrderShipped).not.toHaveBeenCalled()
  })

  it('rechaza un estado inválido', async () => {
    const res = await auth(request(app).post('/api/v1/admin/orders/o1/shipment/events')).send({ status: 'VOLANDO' })
    expect(res.status).toBe(400)
  })
})

describe('GET /admin/shipping', () => {
  it('lista transportadoras e integraciones sin exponer secretos', async () => {
    process.env.ENVIA_WEBHOOK_SECRET = 's'.repeat(64)
    prisma.shippingCarrier.findMany.mockResolvedValue([inter])
    const res = await auth(request(app).get('/api/v1/admin/shipping'))
    delete process.env.ENVIA_WEBHOOK_SECRET
    expect(res.status).toBe(200)
    expect(res.body.carriers).toHaveLength(1)
    expect(res.body.integrations.envia).toMatchObject({ configured: false, webhookSecretSet: true })
    expect(JSON.stringify(res.body)).not.toContain('s'.repeat(64))
  })

  it('PATCH de transportadora valida el enlace', async () => {
    const res = await auth(request(app).patch('/api/v1/admin/shipping/carriers/interrapidisimo')).send({
      trackingUrl: 'http://inseguro.co',
    })
    expect(res.status).toBe(400)
    expect(prisma.shippingCarrier.update).not.toHaveBeenCalled()
  })
})

describe('POST /shipping/webhooks/envia', () => {
  const SECRET = 'f'.repeat(64)
  const body = JSON.stringify({
    type: 'tracking.simple',
    created_at: '2026-12-09 10:00:00',
    data: { trackingNumber: 'ab-123', status: 'Out for Delivery', location: 'Pasto' },
  })
  const send = (sig) => {
    const ts = String(Date.now())
    return request(app)
      .post('/api/v1/shipping/webhooks/envia')
      .set('Content-Type', 'application/json')
      .set('X-Webhook-Event', 'tracking.simple')
      .set('X-Webhook-Timestamp', ts)
      .set('X-Webhook-Id', 'shu-9-8')
      .set(
        'X-Webhook-Signature',
        sig ?? `v1=${crypto.createHmac('sha256', SECRET).update(`${ts}.tracking.simple.${body}`).digest('hex')}`,
      )
      .send(body)
  }

  beforeEach(() => {
    process.env.ENVIA_WEBHOOK_SECRET = SECRET
  })
  afterEach(() => {
    delete process.env.ENVIA_WEBHOOK_SECRET
  })

  it('con firma válida guarda la novedad del pedido de esa guía (idempotente por X-Webhook-Id)', async () => {
    prisma.order.findFirst.mockResolvedValue({ id: 'o1' })
    prisma.order.findUnique.mockResolvedValue({ status: 'SHIPPED', shippedAt: new Date(), deliveredAt: null })
    prisma.shipmentEvent.findFirst.mockResolvedValue({ status: 'OUT_FOR_DELIVERY', occurredAt: new Date() })

    const res = await send()
    expect(res.status).toBe(200)
    expect(prisma.order.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { trackingNumber: 'AB-123' } }),
    )
    expect(prisma.shipmentEvent.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          status: 'OUT_FOR_DELIVERY',
          location: 'Pasto',
          source: 'ENVIA',
          eventKey: 'envia:shu-9-8',
        }),
      ],
      skipDuplicates: true,
    })
  })

  it('firma inválida → 401 y no toca la BD', async () => {
    const res = await send('v1=deadbeef')
    expect(res.status).toBe(401)
    expect(prisma.order.findFirst).not.toHaveBeenCalled()
  })

  it('una guía que no es de ningún pedido responde 200 sin guardar nada', async () => {
    prisma.order.findFirst.mockResolvedValue(null)
    const res = await send()
    expect(res.status).toBe(200)
    expect(prisma.shipmentEvent.createMany).not.toHaveBeenCalled()
  })
})
