import { describe, it, expect } from 'vitest'
import { renderTracking, currentStep, mountTracking } from '../src/lib/order-tracking.js'

const shipped = (tracking = {}) => ({
  status: 'SHIPPED',
  tracking: {
    carrierName: 'Interrapidísimo',
    trackingNumber: 'AB123',
    trackingUrl: 'https://inter.co/r/AB123',
    status: 'IN_TRANSIT',
    statusLabel: 'En camino',
    estimatedDeliveryAt: '2026-12-12T17:00:00Z',
    events: [
      {
        id: 'e2',
        status: 'IN_TRANSIT',
        description: 'Viajando a Pasto',
        location: 'Cali',
        occurredAt: '2026-12-10T15:00:00Z',
      },
      {
        id: 'e1',
        status: 'PICKED_UP',
        description: 'Paquete entregado a Interrapidísimo',
        location: null,
        occurredAt: '2026-12-09T15:00:00Z',
      },
    ],
    ...tracking,
  },
})

describe('currentStep', () => {
  it('sigue el estado del pedido y el reparto', () => {
    expect(currentStep({ status: 'PENDING' })).toBe(0)
    expect(currentStep({ status: 'CONFIRMED' })).toBe(1)
    expect(currentStep({ status: 'SHIPPED', tracking: { status: 'IN_TRANSIT' } })).toBe(3)
    expect(currentStep({ status: 'SHIPPED', tracking: { status: 'OUT_FOR_DELIVERY' } })).toBe(4)
    expect(currentStep({ status: 'DELIVERED' })).toBe(5)
    expect(currentStep({ status: 'CANCELLED' })).toBe(-1)
  })
})

describe('renderTracking', () => {
  it('pedido cancelado → nada', () => {
    expect(renderTracking({ status: 'CANCELLED' })).toBe('')
  })

  it('muestra pasos, guía, enlace y novedades (la más reciente primero)', () => {
    const el = document.createElement('div')
    el.innerHTML = renderTracking(shipped())
    expect(el.querySelector('[aria-current="step"]').textContent).toContain('En camino')
    expect(el.querySelectorAll('.trk-step.is-done')).toHaveLength(3)
    expect(el.querySelector('.trk-guide-number strong').textContent).toBe('AB123')
    expect(el.querySelector('.trk-link').getAttribute('href')).toBe('https://inter.co/r/AB123')
    expect(el.querySelector('.trk-link').textContent).toContain('Interrapidísimo')
    const events = el.querySelectorAll('.trk-event')
    expect(events).toHaveLength(2)
    expect(events[0].classList.contains('is-latest')).toBe(true)
    expect(events[0].textContent).toContain('Viajando a Pasto')
    expect(el.querySelector('.trk-eta').textContent).toContain('Llega aproximadamente')
  })

  it('escapa el texto de la transportadora y no enlaza URLs que no son https', () => {
    const el = document.createElement('div')
    el.innerHTML = renderTracking(
      shipped({
        trackingUrl: 'javascript:alert(1)',
        events: [
          {
            id: 'x',
            status: 'IN_TRANSIT',
            description: '<img src=x onerror=alert(1)>',
            occurredAt: '2026-12-10T15:00:00Z',
          },
        ],
      }),
    )
    expect(el.querySelector('img')).toBeNull()
    expect(el.querySelector('.trk-link')).toBeNull()
    expect(el.querySelector('.trk-event-desc').textContent).toBe('<img src=x onerror=alert(1)>')
  })

  it('avisa cuando hay novedad en el envío', () => {
    const el = document.createElement('div')
    el.innerHTML = renderTracking(shipped({ status: 'EXCEPTION', statusLabel: 'Novedad en el envío' }))
    expect(el.querySelector('.trk-alert').textContent).toContain('Novedad en el envío')
  })

  it('pedido pagado sin guía: muestra los pasos sin bloque de guía', () => {
    const el = document.createElement('div')
    mountTracking(el, { status: 'CONFIRMED', tracking: null })
    expect(el.hidden).toBe(false)
    expect(el.querySelector('.trk-guide')).toBeNull()
    expect(el.querySelector('[aria-current="step"]').textContent).toContain('Pago confirmado')
  })
})
