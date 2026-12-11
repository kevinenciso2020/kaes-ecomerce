import crypto from 'node:crypto'
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'

vi.mock('../../src/services/email.service.js', () => ({
  sendOrderConfirmation: vi.fn().mockResolvedValue(true),
  sendOrderCancelled: vi.fn().mockResolvedValue(true),
  sendOrderShipped: vi.fn().mockResolvedValue(true),
}))

const { prisma } = await import('../../src/config/prisma.js')
const { setShipment, addShipmentEvent, handleEnviaWebhook } = await import('../../src/services/shipping.service.js')

const SECRET = 'c'.repeat(64)

beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "shipment_events", "order_status_logs", "order_items", "orders", "users" CASCADE',
  )
  process.env.ENVIA_WEBHOOK_SECRET = SECRET
})

afterAll(async () => {
  delete process.env.ENVIA_WEBHOOK_SECRET
  await prisma.$disconnect()
})

let seq = 0
const paidOrder = async (status = 'CONFIRMED') => {
  const user = await prisma.user.create({
    data: { email: `s${++seq}@test.co`, password: 'x', name: 'Cliente', emailVerified: true },
  })
  return prisma.order.create({
    data: { userId: user.id, status, subtotal: 50000, total: 50000, stockDeducted: true, paidAt: new Date() },
  })
}

// Hora de Colombia (como la envía Envia), un minuto después de "ahora": la novedad
// debe ser posterior a la de la guía. Una fecha fija caduca y rompe el test.
const colombiaNow = () => new Date(Date.now() + 60_000 - 5 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ')

const webhook = (trackingNumber, status, id) => {
  const body = JSON.stringify({
    type: 'tracking.simple',
    created_at: colombiaNow(),
    data: { trackingNumber, status, location: 'Pasto' },
  })
  const ts = String(Date.now())
  const sig = `v1=${crypto.createHmac('sha256', SECRET).update(`${ts}.tracking.simple.${body}`).digest('hex')}`
  return handleEnviaWebhook({
    headers: {
      'x-webhook-event': 'tracking.simple',
      'x-webhook-timestamp': ts,
      'x-webhook-id': id,
      'x-webhook-signature': sig,
    },
    rawBody: Buffer.from(body),
  })
}

describe('Rastreo de envíos (BD real)', () => {
  it('las transportadoras por defecto vienen de la migración', async () => {
    const codes = (await prisma.shippingCarrier.findMany()).map((c) => c.code)
    expect(codes).toEqual(expect.arrayContaining(['interrapidisimo', 'servientrega', 'coordinadora', 'mensajero']))
  })

  it('asignar la guía despacha la orden y deja el historial', async () => {
    const o = await paidOrder()
    const { order, shippedNow } = await setShipment(
      o.id,
      { carrierCode: 'interrapidisimo', trackingNumber: 'ab123' },
      { userId: null },
    )
    expect(shippedNow).toBe(true)
    expect(order.status).toBe('SHIPPED')
    expect(order.trackingNumber).toBe('AB123')
    expect(order.shipmentStatus).toBe('PICKED_UP')
    expect(order.shippedAt).toBeTruthy()
    expect(order.shipmentEvents).toHaveLength(1)
    expect(order.statusLogs.at(-1)).toMatchObject({
      fromStatus: 'CONFIRMED',
      toStatus: 'SHIPPED',
      note: 'Guía AB123 (Interrapidísimo)',
    })
  })

  it('el mismo webhook dos veces a la vez guarda una sola novedad', async () => {
    const o = await paidOrder()
    await setShipment(o.id, { carrierCode: 'interrapidisimo', trackingNumber: 'XY9' })
    await Promise.all([webhook('XY9', 'Out for Delivery', 'shu-1-9'), webhook('XY9', 'Out for Delivery', 'shu-1-9')])
    const events = await prisma.shipmentEvent.findMany({ where: { orderId: o.id, source: 'ENVIA' } })
    expect(events).toHaveLength(1)
    expect((await prisma.order.findUnique({ where: { id: o.id } })).shipmentStatus).toBe('OUT_FOR_DELIVERY')
  })

  it('"Entregado" (webhook o a mano) cierra la orden una sola vez', async () => {
    const o = await paidOrder()
    await setShipment(o.id, { carrierCode: 'interrapidisimo', trackingNumber: 'DL1' })
    const r = await webhook('DL1', 'Delivered', 'shu-2-3')
    expect(r.deliveredNow).toBe(true)
    const again = await addShipmentEvent(o.id, { status: 'DELIVERED', description: 'Confirmado por el cliente' })
    expect(again.deliveredNow).toBe(false)
    const order = await prisma.order.findUnique({ where: { id: o.id }, include: { statusLogs: true } })
    expect(order.status).toBe('DELIVERED')
    expect(order.deliveredAt).toBeTruthy()
    expect(order.statusLogs.filter((l) => l.toStatus === 'DELIVERED')).toHaveLength(1)
  })

  it('no se puede despachar un pedido sin pagar', async () => {
    const o = await paidOrder('PENDING')
    await expect(setShipment(o.id, { carrierCode: 'interrapidisimo', trackingNumber: 'Z1' })).rejects.toMatchObject({
      status: 409,
    })
  })
})
