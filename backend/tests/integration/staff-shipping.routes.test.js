import { describe, it, expect, vi, beforeEach } from 'vitest'
import jwt from 'jsonwebtoken'

vi.mock('../../src/config/prisma.js', () => ({ prisma: { user: { findFirst: vi.fn() } } }))
vi.mock('../../src/services/staff.service.js', () => ({
  getActivePermissionKeys: vi.fn(),
  recordActivity: vi.fn(),
}))
vi.mock('../../src/services/admin-orders.service.js', () => ({
  listOrders: vi.fn(),
  getOrderById: vi.fn(),
  updateOrderStatus: vi.fn(),
}))
vi.mock('../../src/services/shipping.service.js', () => ({
  listCarriers: vi.fn(),
  listShipmentBoard: vi.fn(),
  setShipment: vi.fn(),
  addShipmentEvent: vi.fn(),
  syncShipment: vi.fn(),
}))
vi.mock('../../src/services/email.service.js', async (orig) => ({
  ...(await orig()),
  sendOrderShipped: vi.fn().mockResolvedValue(true),
}))

import request from 'supertest'
import app from '../../src/app.js'
import { prisma } from '../../src/config/prisma.js'
import * as Staff from '../../src/services/staff.service.js'
import * as Orders from '../../src/services/admin-orders.service.js'
import * as Shipping from '../../src/services/shipping.service.js'
import { sendOrderShipped } from '../../src/services/email.service.js'

const token = (role) => jwt.sign({ id: 's1', email: 's@a.com', role }, process.env.JWT_SECRET, { expiresIn: '15m' })
const as = (req, role = 'SUPERVISOR') => req.set('Authorization', `Bearer ${token(role)}`)
const withPerms = (...perms) => Staff.getActivePermissionKeys.mockResolvedValue(perms)

const shippedOrder = {
  id: 'o1',
  status: 'SHIPPED',
  carrierCode: 'interrapidisimo',
  trackingNumber: 'AB1',
  payment: { status: 'COMPLETED', provider: 'WOMPI', providerFee: 900, providerPaymentId: 'w-1' },
  profit: { net: 1 },
  items: [{ id: 'i1', unitCost: 20000 }],
}

beforeEach(() => {
  vi.resetAllMocks()
  prisma.user.findFirst.mockResolvedValue({ id: 's1' })
  Orders.getOrderById.mockResolvedValue({ id: 'o1', status: 'CONFIRMED' })
  sendOrderShipped.mockResolvedValue(true)
})

describe('envíos en el portal del equipo', () => {
  it('sin permiso de pedidos → 403', async () => {
    withPerms('messages.read')
    expect((await as(request(app).get('/api/v1/staff/shipping'))).status).toBe(403)
    expect(
      (await as(request(app).put('/api/v1/staff/orders/o1/shipment')).send({ carrierCode: 'x', trackingNumber: '1' }))
        .status,
    ).toBe(403)
  })

  it('ve sólo las transportadoras activas y si Envia está conectado (sin webhook ni panel)', async () => {
    withPerms('orders.prepare')
    Shipping.listCarriers.mockResolvedValue([{ code: 'interrapidisimo', name: 'Interrapidísimo', isActive: true }])
    const res = await as(request(app).get('/api/v1/staff/shipping'), 'COLLABORATOR')
    expect(res.status).toBe(200)
    expect(Shipping.listCarriers).toHaveBeenCalledWith({ activeOnly: true })
    expect(res.body.integrations).toEqual({ envia: { configured: false } })
  })

  it('despacha con guía, registra la actividad, avisa al cliente y oculta costos y pago', async () => {
    withPerms('orders.prepare')
    Shipping.setShipment.mockResolvedValue({ order: shippedOrder, shippedNow: true })
    const res = await as(request(app).put('/api/v1/staff/orders/o1/shipment'), 'COLLABORATOR').send({
      carrierCode: 'interrapidisimo',
      trackingNumber: 'AB1',
    })
    expect(res.status).toBe(200)
    expect(Shipping.setShipment).toHaveBeenCalledWith(
      'o1',
      expect.objectContaining({ carrierCode: 'interrapidisimo' }),
      { userId: 's1' },
    )
    expect(Staff.recordActivity).toHaveBeenCalledWith(
      's1',
      'shipment.updated',
      expect.objectContaining({ entityId: 'o1' }),
    )
    await vi.waitFor(() => expect(sendOrderShipped).toHaveBeenCalledWith('o1'))
    expect(res.body.payment).toEqual({ status: 'COMPLETED', provider: 'WOMPI' })
    expect(res.body).not.toHaveProperty('profit')
    expect(res.body.items[0]).not.toHaveProperty('unitCost')
  })

  it('«Preparar pedidos» no despacha pedidos que no ve (entregados)', async () => {
    withPerms('orders.prepare')
    Orders.getOrderById.mockResolvedValue({ id: 'o1', status: 'DELIVERED' })
    const res = await as(request(app).put('/api/v1/staff/orders/o1/shipment'), 'COLLABORATOR').send({
      carrierCode: 'interrapidisimo',
      trackingNumber: 'AB1',
    })
    expect(res.status).toBe(404)
    expect(Shipping.setShipment).not.toHaveBeenCalled()
  })

  it('«Entregado» exige el permiso «Pedidos»', async () => {
    withPerms('orders.prepare')
    const denied = await as(request(app).post('/api/v1/staff/orders/o1/shipment/events'), 'COLLABORATOR').send({
      status: 'DELIVERED',
    })
    expect(denied.status).toBe(403)
    expect(Shipping.addShipmentEvent).not.toHaveBeenCalled()

    withPerms('orders.manage')
    Shipping.addShipmentEvent.mockResolvedValue({ order: { ...shippedOrder, status: 'DELIVERED' }, shippedNow: false })
    const ok = await as(request(app).post('/api/v1/staff/orders/o1/shipment/events')).send({
      status: 'DELIVERED',
      location: 'Pasto',
    })
    expect(ok.status).toBe(200)
    expect(Staff.recordActivity).toHaveBeenCalledWith(
      's1',
      'shipment.event_added',
      expect.objectContaining({ meta: { status: 'DELIVERED', location: 'Pasto' } }),
    )
  })

  it('el tablero de entregados es sólo para «Pedidos»', async () => {
    withPerms('orders.prepare')
    const denied = await as(request(app).get('/api/v1/staff/shipping/orders?view=delivered'), 'COLLABORATOR')
    expect(denied.status).toBe(403)

    Shipping.listShipmentBoard.mockResolvedValue({
      orders: [],
      total: 0,
      page: 1,
      totalPages: 0,
      counts: { to_ship: 2, in_transit: 1, delivered: 9 },
    })
    const res = await as(request(app).get('/api/v1/staff/shipping/orders?view=to_ship'), 'COLLABORATOR')
    expect(res.status).toBe(200)
    expect(res.body.counts).toEqual({ to_ship: 2, in_transit: 1 })
  })

  it('pasar a «Enviado» desde el estado también avisa al cliente', async () => {
    withPerms('orders.manage')
    Orders.updateOrderStatus.mockResolvedValue({ id: 'o1', status: 'SHIPPED', changed: true })
    const res = await as(request(app).put('/api/v1/staff/orders/o1/status')).send({ status: 'SHIPPED' })
    expect(res.status).toBe(200)
    await vi.waitFor(() => expect(sendOrderShipped).toHaveBeenCalledWith('o1'))
  })
})
