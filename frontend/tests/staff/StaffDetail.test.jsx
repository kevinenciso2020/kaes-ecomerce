import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import React from 'react'

vi.mock('../../src/lib/api.js', () => ({
  api: {
    admin: {
      staffMember: vi.fn(),
      setStaffPermission: vi.fn(),
      updateStaff: vi.fn(),
      resendStaffInvitation: vi.fn(),
      staffList: vi.fn(),
      inviteStaff: vi.fn(),
    },
  },
  bootstrapAuth: vi.fn(),
}))

import { api, bootstrapAuth } from '../../src/lib/api.js'
import StaffDetail from '../../src/components/admin/StaffDetail.jsx'
import StaffSection from '../../src/components/admin/StaffSection.jsx'

afterEach(cleanup)
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal(
    'confirm',
    vi.fn(() => true),
  )
})

const metrics = {
  windowDays: 30,
  logins: 3,
  ordersHandled: 2,
  orderStatusChanges: 4,
  productsCreated: 0,
  productsUpdated: 1,
  stockUpdates: 5,
  couponsCreated: 0,
  messagesRead: 2,
  totalActions: 14,
  lastActivityAt: null,
  recentActivity: [],
}
const member = (perms) => ({
  id: 's1',
  name: 'Carlos Ruiz',
  email: 'carlos@kaes.test',
  role: 'SUPERVISOR',
  isActive: true,
  invitationPending: false,
  createdAt: '2026-12-01T00:00:00Z',
  lastLoginAt: null,
  phone: null,
  metrics,
  permissions: perms,
})
const orders = (status) => ({
  key: 'orders.manage',
  label: 'Pedidos',
  description: 'd',
  status,
  active: status === 'active',
  expiresAt: null,
  revokedAt: status === 'revoked' ? '2026-12-02T00:00:00Z' : null,
})

describe('StaffDetail', () => {
  it('sólo el super admin', async () => {
    bootstrapAuth.mockResolvedValue({ role: 'ADMIN' })
    render(<StaffDetail id="s1" />)
    expect(await screen.findByText(/solo el super administrador/i)).toBeTruthy()
    expect(api.admin.staffMember).not.toHaveBeenCalled()
  })

  it('interruptor verde/rojo y métricas', async () => {
    bootstrapAuth.mockResolvedValue({ role: 'SUPER_ADMIN' })
    api.admin.staffMember.mockResolvedValue(member([orders('revoked')]))
    render(<StaffDetail id="s1" />)
    const sw = await screen.findByRole('switch')
    expect(sw.className).toContain('revoked')
    expect(sw.getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText('Actualizaciones de stock').previousSibling.textContent).toBe('5')
  })

  it('activar pide la duración y la envía', async () => {
    bootstrapAuth.mockResolvedValue({ role: 'SUPER_ADMIN' })
    api.admin.staffMember.mockResolvedValue(member([orders('off')]))
    api.admin.setStaffPermission.mockResolvedValue(member([{ ...orders('active'), expiresAt: '2026-12-15T00:00:00Z' }]))
    render(<StaffDetail id="s1" />)
    fireEvent.click(await screen.findByRole('switch'))
    fireEvent.change(screen.getByLabelText('Duración de Pedidos'), { target: { value: '7' } })
    fireEvent.click(screen.getByText('Activar'))
    await waitFor(() =>
      expect(api.admin.setStaffPermission).toHaveBeenCalledWith('s1', 'orders.manage', true, { days: 7 }),
    )
    expect((await screen.findByRole('switch')).className).toContain('on')
  })

  it('revocar pide confirmación', async () => {
    bootstrapAuth.mockResolvedValue({ role: 'SUPER_ADMIN' })
    api.admin.staffMember.mockResolvedValue(member([orders('active')]))
    api.admin.setStaffPermission.mockResolvedValue(member([orders('revoked')]))
    render(<StaffDetail id="s1" />)
    fireEvent.click(await screen.findByRole('switch'))
    await waitFor(() => expect(api.admin.setStaffPermission).toHaveBeenCalledWith('s1', 'orders.manage', false))
    expect(confirm).toHaveBeenCalled()
  })
})

describe('StaffSection', () => {
  it('invita con los permisos elegidos', async () => {
    bootstrapAuth.mockResolvedValue({ role: 'SUPER_ADMIN' })
    api.admin.staffList.mockResolvedValue([])
    api.admin.inviteStaff.mockResolvedValue({ id: 'c1', name: 'Ana', email: 'ana@kaes.test', emailSent: true })
    render(<StaffSection role="COLLABORATOR" />)
    fireEvent.click(await screen.findByText('+ Nuevo colaborador'))
    fireEvent.change(screen.getByLabelText(/Nombre completo/), { target: { value: 'Ana' } })
    fireEvent.change(screen.getByLabelText(/Correo/), { target: { value: 'ana@kaes.test' } })
    fireEvent.click(screen.getByRole('switch', { name: 'Preparar pedidos' }))
    fireEvent.click(screen.getByText('Crear y enviar invitación'))
    await waitFor(() =>
      expect(api.admin.inviteStaff).toHaveBeenCalledWith({
        name: 'Ana',
        email: 'ana@kaes.test',
        phone: undefined,
        role: 'COLLABORATOR',
        permissions: [{ permission: 'orders.prepare', duration: { unlimited: true } }],
      }),
    )
    expect(await screen.findByText(/recibirá un correo/)).toBeTruthy()
  })
})
