import { describe, it, expect } from 'vitest'
import { toDuration, permissionStatusText, activityDetail, staffCall } from '../../src/lib/staff.js'
import { isStaffRole, isAdminRole } from '../../src/lib/roles.js'
import { isTeamPath } from '../../src/lib/security-headers.js'

describe('toDuration', () => {
  it('ilimitado, días y fecha', () => {
    expect(toDuration('unlimited')).toEqual({ unlimited: true })
    expect(toDuration('7')).toEqual({ days: 7 })
    expect(toDuration('date', '2027-01-15')).toEqual({ until: '2027-01-16T04:59:59.000Z' })
  })
  it('fecha vacía → null', () => expect(toDuration('date', '')).toBeNull())
})

describe('permissionStatusText', () => {
  it('describe cada estado', () => {
    expect(permissionStatusText({ status: 'active', expiresAt: null })).toBe('Activo · ilimitado')
    expect(permissionStatusText({ status: 'active', expiresAt: '2027-01-01T00:00:00Z' })).toMatch(/^Activo · vence el/)
    expect(permissionStatusText({ status: 'revoked', revokedAt: '2026-12-01T00:00:00Z' })).toMatch(/^Revocado el/)
    expect(permissionStatusText({ status: 'expired', expiresAt: '2026-12-01T00:00:00Z' })).toMatch(/^Venció el/)
    expect(permissionStatusText({ status: 'off' })).toBe('Nunca otorgado')
  })
})

describe('activityDetail', () => {
  it('cambio de estado de pedido', () => {
    expect(
      activityDetail({
        action: 'order.status_changed',
        entityId: 'abcdefgh12345678',
        meta: { from: 'CONFIRMED', to: 'SHIPPED', note: 'Guía 1' },
      }),
    ).toBe(' · pedido #12345678: Pagado → Enviado (Guía 1)')
  })
  it('nombre o código', () => {
    expect(activityDetail({ action: 'product.updated', meta: { name: 'Camisa' } })).toBe(' · Camisa')
    expect(activityDetail({ action: 'coupon.created', meta: { code: 'X10' } })).toBe(' · X10')
    expect(activityDetail({ action: 'login' })).toBe('')
  })
})

describe('staffCall', () => {
  it('avisa sólo cuando se perdió un permiso', async () => {
    const lost = []
    const fail = (status, code) => () => Promise.reject(Object.assign(new Error('x'), { status, code }))
    await expect(staffCall(fail(403, 'STAFF_PERMISSION_REQUIRED'), () => lost.push(1))).rejects.toThrow()
    await expect(staffCall(fail(500), () => lost.push(2))).rejects.toThrow()
    expect(lost).toEqual([1])
    expect(await staffCall(() => Promise.resolve(5))).toBe(5)
  })
})

describe('roles y rutas', () => {
  it('el equipo no es admin', () => {
    expect(isStaffRole('SUPERVISOR')).toBe(true)
    expect(isStaffRole('COLLABORATOR')).toBe(true)
    expect(isStaffRole('ADMIN')).toBe(false)
    expect(isAdminRole('SUPERVISOR')).toBe(false)
  })
  it('isTeamPath', () => {
    expect(isTeamPath('/equipo')).toBe(true)
    expect(isTeamPath('/equipo/activar')).toBe(true)
    expect(isTeamPath('/equipos')).toBe(false)
  })
})
