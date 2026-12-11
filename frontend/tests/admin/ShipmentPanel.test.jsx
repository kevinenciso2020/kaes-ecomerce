import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import React from 'react'

vi.mock('../../src/lib/api.js', () => ({
  api: {
    admin: {
      shipping: vi.fn(),
      setShipment: vi.fn(),
      addShipmentEvent: vi.fn(),
      syncShipment: vi.fn(),
      orderDetail: vi.fn(),
    },
  },
}))

import { api } from '../../src/lib/api.js'
import ShipmentPanel from '../../src/components/admin/ShipmentPanel.jsx'

const carriers = [
  { code: 'interrapidisimo', name: 'Interrapidísimo', trackingUrl: 'https://inter.co/r/{guia}', isActive: true },
  { code: 'deprisa', name: 'Deprisa', trackingUrl: null, isActive: false },
  { code: 'mensajero', name: 'Mensajero propio / local', trackingUrl: null, isActive: true },
]

beforeEach(() => {
  vi.clearAllMocks()
  api.admin.shipping.mockResolvedValue({ carriers, integrations: { envia: { configured: false } } })
})

describe('ShipmentPanel', () => {
  it('un pedido sin pagar no se puede despachar', () => {
    render(<ShipmentPanel order={{ id: 'o1', status: 'PENDING' }} />)
    expect(screen.getByText(/cuando el pago esté confirmado/)).toBeTruthy()
  })

  it('despacha con transportadora y guía; las inactivas no aparecen y Envia sin configurar está deshabilitado', async () => {
    const onUpdated = vi.fn()
    const showToast = vi.fn()
    api.admin.setShipment.mockResolvedValue({ id: 'o1', status: 'SHIPPED' })
    render(<ShipmentPanel order={{ id: 'o1', status: 'CONFIRMED' }} onUpdated={onUpdated} showToast={showToast} />)

    const select = await screen.findByLabelText('Transportadora')
    await waitFor(() => expect(select.querySelectorAll('option')).toHaveLength(3)) // "Elige…" + 2 activas
    expect(screen.queryByRole('option', { name: 'Deprisa' })).toBeNull()
    expect(screen.getByRole('option', { name: /Envia\.com/ }).disabled).toBe(true)

    fireEvent.change(select, { target: { value: 'interrapidisimo' } })
    fireEvent.change(screen.getByLabelText(/Número de guía/), { target: { value: ' 7000 1234 ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Despachar pedido' }))

    await waitFor(() =>
      expect(api.admin.setShipment).toHaveBeenCalledWith('o1', {
        carrierCode: 'interrapidisimo',
        trackingNumber: '70001234',
        estimatedDeliveryAt: null,
        provider: 'MANUAL',
      }),
    )
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith({ id: 'o1', status: 'SHIPPED' }))
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }))
  })

  it('con guía muestra el resumen, el enlace y deja agregar novedades', async () => {
    api.admin.addShipmentEvent.mockResolvedValue({ id: 'o1', status: 'DELIVERED' })
    const order = {
      id: 'o1',
      status: 'SHIPPED',
      carrierCode: 'interrapidisimo',
      trackingNumber: 'AB1',
      shipmentStatus: 'IN_TRANSIT',
      shipmentProvider: 'MANUAL',
      carrier: carriers[0],
      shipmentEvents: [
        {
          id: 'e1',
          status: 'PICKED_UP',
          description: 'Entregado a Inter',
          occurredAt: '2026-12-09T15:00:00Z',
          source: 'MANUAL',
        },
      ],
    }
    render(<ShipmentPanel order={order} onUpdated={vi.fn()} showToast={vi.fn()} />)
    expect(screen.getByRole('link', { name: /Abrir rastreo/ }).getAttribute('href')).toBe('https://inter.co/r/AB1')
    expect(screen.getByText(/Entregado a Inter/)).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Estado'), { target: { value: 'DELIVERED' } })
    fireEvent.change(screen.getByLabelText(/Ciudad/), { target: { value: 'Pasto' } })
    fireEvent.click(screen.getByRole('button', { name: 'Agregar' }))
    await waitFor(() =>
      expect(api.admin.addShipmentEvent).toHaveBeenCalledWith('o1', {
        status: 'DELIVERED',
        description: 'Entregado',
        location: 'Pasto',
      }),
    )
  })
})
