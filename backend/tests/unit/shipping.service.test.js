import { describe, it, expect, vi } from 'vitest'

vi.mock('../../src/config/prisma.js', () => ({ prisma: {} }))

const { withCustomerTracking, eventsFromEnviaTracking } = await import('../../src/services/shipping.service.js')

describe('withCustomerTracking', () => {
  it('sin envío → tracking null', () => {
    expect(withCustomerTracking({ id: 'o1', carrier: null, shipmentEvents: [] }).tracking).toBeNull()
  })

  it('arma el enlace con la guía y quita datos internos', () => {
    const order = {
      id: 'o1',
      carrierCode: 'inter',
      trackingNumber: 'AB1',
      shipmentStatus: 'IN_TRANSIT',
      shipmentProvider: 'ENVIA',
      trackingSyncedAt: new Date(),
      carrier: { name: 'Interrapidísimo', trackingUrl: 'https://inter.co/r/{guia}' },
      shipmentEvents: [
        { id: 'e1', status: 'IN_TRANSIT', description: 'En camino', location: null, occurredAt: new Date() },
      ],
    }
    const out = withCustomerTracking(order)
    expect(out.tracking).toMatchObject({
      carrierName: 'Interrapidísimo',
      trackingNumber: 'AB1',
      trackingUrl: 'https://inter.co/r/AB1',
      status: 'IN_TRANSIT',
      statusLabel: 'En camino',
    })
    expect(out.tracking.events[0].statusLabel).toBe('En camino')
    expect(out).not.toHaveProperty('carrier')
    expect(out).not.toHaveProperty('shipmentEvents')
    expect(out).not.toHaveProperty('shipmentProvider')
  })
})

describe('eventsFromEnviaTracking', () => {
  it('convierte el historial y usa el estado general en el último evento', () => {
    const { events, estimatedDeliveryAt } = eventsFromEnviaTracking({
      trackingNumber: 'AB1',
      status: 'Delivered',
      estimatedDelivery: '2026-12-10 18:00:00',
      eventHistory: [
        { event: 'Recogido en origen', location: 'Cali', date: '2026-12-08 09:00:00' },
        { event: 'Recibido por destinatario', location: 'Pasto', date: '2026-12-09 15:00:00' },
      ],
    })
    expect(events.map((e) => e.status)).toEqual(['PICKED_UP', 'DELIVERED'])
    expect(events[0].eventKey).toMatch(/^envia:/)
    expect(events[0].eventKey).not.toBe(events[1].eventKey)
    expect(estimatedDeliveryAt.toISOString()).toBe('2026-12-10T23:00:00.000Z')
  })

  it('sin historial crea un evento con el estado general', () => {
    const { events } = eventsFromEnviaTracking({ trackingNumber: 'AB1', status: 'Created', eventHistory: [] })
    expect(events).toHaveLength(1)
    expect(events[0].status).toBe('LABEL_CREATED')
  })
})
