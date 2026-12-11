import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import React from 'react'

vi.mock('../../src/lib/api.js', () => ({
  api: {
    staff: {
      me: vi.fn(),
      orders: vi.fn(),
      orderDetail: vi.fn(),
      updateOrder: vi.fn(),
      products: vi.fn(),
      messages: vi.fn(),
      sales: vi.fn(),
      team: vi.fn(),
      coupons: vi.fn(),
      shipping: vi.fn(),
      shippingBoard: vi.fn(),
      setShipment: vi.fn(),
      addShipmentEvent: vi.fn(),
      syncShipment: vi.fn(),
    },
    admin: {},
    auth: { changePassword: vi.fn(), acceptInvitation: vi.fn() },
  },
  bootstrapAuth: vi.fn(),
}))
vi.mock('../../src/stores/auth.store.js', () => ({ clearAuth: vi.fn(() => Promise.resolve()) }))

import { api, bootstrapAuth } from '../../src/lib/api.js'
import StaffPortal from '../../src/components/staff/StaffPortal.jsx'
import AcceptInvitation from '../../src/components/staff/AcceptInvitation.jsx'

afterEach(() => {
  cleanup()
  window.location.hash = ''
})
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal(
    'confirm',
    vi.fn(() => true),
  )
})

const perm = (key, label, status = 'active') => ({
  key,
  label,
  description: '',
  status,
  active: status === 'active',
  expiresAt: null,
  revokedAt: status === 'revoked' ? '2026-12-01T00:00:00Z' : null,
})

const collaborator = {
  id: 'u1',
  name: 'Ana Pérez',
  email: 'ana@kaes.test',
  role: 'COLLABORATOR',
  roleLabel: 'Colaborador',
  permissions: [
    perm('orders.prepare', 'Preparar pedidos'),
    perm('stock.update', 'Actualizar stock', 'revoked'),
    perm('products.view', 'Ver productos', 'off'),
    perm('messages.read', 'Leer mensajes', 'off'),
  ],
}

describe('StaffPortal', () => {
  it('un cliente no entra', async () => {
    bootstrapAuth.mockResolvedValue({ role: 'CUSTOMER' })
    render(<StaffPortal />)
    expect(await screen.findByText(/solo para el equipo/i)).toBeTruthy()
    expect(api.staff.me).not.toHaveBeenCalled()
  })

  it('un admin ve el enlace a su panel', async () => {
    bootstrapAuth.mockResolvedValue({ role: 'SUPER_ADMIN' })
    render(<StaffPortal />)
    expect(await screen.findByText(/panel de administración/i)).toBeTruthy()
  })

  it('muestra sólo las pestañas de los permisos activos', async () => {
    bootstrapAuth.mockResolvedValue({ role: 'COLLABORATOR' })
    api.staff.me.mockResolvedValue(collaborator)
    render(<StaffPortal />)
    expect(await screen.findByText('Hola, Ana')).toBeTruthy()
    const tabs = screen.getAllByRole('tab').map((t) => t.textContent)
    expect(tabs).toEqual(['Inicio', 'Pedidos', 'Envíos', 'Mi cuenta'])
    expect(screen.getByText(/Revocado el/)).toBeTruthy()
  })

  it('el colaborador despacha un pedido pagado con guía, pero no lo marca como entregado', async () => {
    bootstrapAuth.mockResolvedValue({ role: 'COLLABORATOR' })
    api.staff.me.mockResolvedValue(collaborator)
    api.staff.shipping.mockResolvedValue({
      carriers: [{ code: 'interrapidisimo', name: 'Interrapidísimo', trackingUrl: null, isActive: true }],
      integrations: { envia: { configured: false } },
    })
    api.staff.orders.mockResolvedValue({
      orders: [
        {
          id: 'ord_0000ABCD1234',
          status: 'CONFIRMED',
          total: 50000,
          createdAt: '2026-12-01T10:00:00Z',
          items: [{ quantity: 2 }],
          user: { name: 'Luis' },
        },
      ],
      totalPages: 1,
    })
    api.staff.orderDetail.mockResolvedValue({
      id: 'ord_0000ABCD1234',
      status: 'CONFIRMED',
      total: 50000,
      createdAt: '2026-12-01T10:00:00Z',
      items: [{ id: 'i1', quantity: 2, size: 'M', product: { name: 'Camisa' } }],
      shippingAddress: { fullName: 'Luis', street: 'Cra 1', city: 'Bogotá' },
    })
    api.staff.setShipment.mockResolvedValue({
      id: 'ord_0000ABCD1234',
      status: 'SHIPPED',
      total: 50000,
      createdAt: '2026-12-01T10:00:00Z',
      items: [],
      shippingAddress: {},
      carrierCode: 'interrapidisimo',
      trackingNumber: '99',
      shipmentStatus: 'PICKED_UP',
      carrier: { name: 'Interrapidísimo' },
      shipmentEvents: [],
    })
    render(<StaffPortal />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Pedidos' }))
    fireEvent.click(await screen.findByText('#ABCD1234'))
    expect(await screen.findByText(/2 × Camisa — M/)).toBeTruthy()
    expect(screen.queryByText(/Entregado»/)).toBeNull()
    expect(screen.queryByText('Marcar «Enviado»')).toBeNull()

    const select = await screen.findByLabelText('Transportadora')
    await waitFor(() => expect(select.querySelectorAll('option')).toHaveLength(2))
    fireEvent.change(select, { target: { value: 'interrapidisimo' } })
    fireEvent.change(screen.getByLabelText(/Número de guía/), { target: { value: '99' } })
    fireEvent.click(screen.getByRole('button', { name: 'Despachar pedido' }))
    await waitFor(() =>
      expect(api.staff.setShipment).toHaveBeenCalledWith(
        'ord_0000ABCD1234',
        expect.objectContaining({ carrierCode: 'interrapidisimo', trackingNumber: '99' }),
      ),
    )
    expect(await screen.findByText(/le avisamos al cliente/)).toBeTruthy()
    // Sin «Pedidos», la novedad «Entregado» no se ofrece.
    expect(screen.queryByRole('option', { name: 'Entregado' })).toBeNull()
  })

  it('si el API dice que se perdió el permiso, recarga los permisos y avisa', async () => {
    bootstrapAuth.mockResolvedValue({ role: 'COLLABORATOR' })
    api.staff.me.mockResolvedValueOnce(collaborator).mockResolvedValueOnce({
      ...collaborator,
      permissions: collaborator.permissions.map((p) => ({ ...p, status: 'revoked', active: false })),
    })
    api.staff.orders.mockRejectedValue(
      Object.assign(new Error('Ya no tienes este permiso'), { status: 403, code: 'STAFF_PERMISSION_REQUIRED' }),
    )
    render(<StaffPortal />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Pedidos' }))
    expect(await screen.findByText(/fue revocado o venció/)).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Pedidos' })).toBeNull())
  })
})

describe('AcceptInvitation', () => {
  const setSearch = (s) => window.history.replaceState({}, '', `/equipo/activar${s}`)

  it('sin token válido explica qué hacer', () => {
    setSearch('?token=123')
    render(<AcceptInvitation />)
    expect(screen.getByText('Enlace no válido')).toBeTruthy()
  })

  it('valida la contraseña y activa la cuenta', async () => {
    const token = 'a'.repeat(64)
    setSearch(`?token=${token}`)
    api.auth.acceptInvitation.mockResolvedValue({ message: 'ok' })
    render(<AcceptInvitation />)
    const [p1, p2] = screen.getAllByLabelText(/contraseña/i)
    fireEvent.change(p1, { target: { value: 'solotexto' } })
    fireEvent.change(p2, { target: { value: 'solotexto' } })
    fireEvent.click(screen.getByText('Activar mi cuenta'))
    expect(await screen.findByText(/al menos un número/)).toBeTruthy()
    expect(api.auth.acceptInvitation).not.toHaveBeenCalled()
    fireEvent.change(p1, { target: { value: 'Clave-2026' } })
    fireEvent.change(p2, { target: { value: 'Clave-2026' } })
    fireEvent.click(screen.getByText('Activar mi cuenta'))
    expect(await screen.findByText('¡Cuenta activada!')).toBeTruthy()
    expect(api.auth.acceptInvitation).toHaveBeenCalledWith(token, 'Clave-2026')
  })
})
