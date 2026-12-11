import { describe, it, expect } from 'vitest'
import { resolveExpiry, permissionStatus } from '../../src/services/staff.service.js'
import { stripInternal } from '../../src/middleware/staff.middleware.js'
import {
  ROLE_STAFF_PERMISSIONS,
  STAFF_PERMISSIONS as P,
  isPermissionActive,
} from '../../src/config/staff-permissions.js'

const now = new Date('2026-12-09T12:00:00Z')
const day = 24 * 60 * 60 * 1000

describe('resolveExpiry', () => {
  it('ilimitado → null', () => expect(resolveExpiry({ unlimited: true }, now)).toBeNull())
  it('días → fecha futura', () => expect(resolveExpiry({ days: 7 }, now)).toEqual(new Date(now.getTime() + 7 * day)))
  it('fecha futura → esa fecha', () => {
    expect(resolveExpiry({ until: '2026-12-31T23:59:00Z' }, now)).toEqual(new Date('2026-12-31T23:59:00Z'))
  })
  it.each([
    [{}],
    [{ days: 0 }],
    [{ days: 4000 }],
    [{ days: 1.5 }],
    [{ until: '2026-12-01T00:00:00Z' }],
    [{ until: 'no-es-fecha' }],
  ])('rechaza %j', (d) => {
    expect(() => resolveExpiry(d, now)).toThrow(expect.objectContaining({ status: 400 }))
  })
})

describe('estado de un permiso', () => {
  it('activo, vencido, revocado y sin dar', () => {
    expect(permissionStatus({ expiresAt: null, revokedAt: null }, now)).toBe('active')
    expect(permissionStatus({ expiresAt: new Date(now.getTime() + day), revokedAt: null }, now)).toBe('active')
    expect(permissionStatus({ expiresAt: new Date(now.getTime() - 1), revokedAt: null }, now)).toBe('expired')
    expect(permissionStatus({ expiresAt: null, revokedAt: now }, now)).toBe('revoked')
    expect(permissionStatus(undefined, now)).toBe('off')
    expect(isPermissionActive({ expiresAt: new Date(now.getTime() - 1) }, now)).toBe(false)
  })
})

describe('catálogo por rol', () => {
  it('el colaborador no puede tener permisos del supervisor', () => {
    const col = ROLE_STAFF_PERMISSIONS.COLLABORATOR
    for (const p of [P.ORDERS_MANAGE, P.PRODUCTS_MANAGE, P.COUPONS_CREATE, P.SALES_VIEW, P.TEAM_VIEW]) {
      expect(col).not.toContain(p)
    }
  })
})

describe('stripInternal', () => {
  it('quita costos, ganancias y datos de pago a cualquier profundidad', () => {
    const out = stripInternal({
      id: 'o1',
      profit: { net: 5 },
      paymentProofUrl: 'x',
      items: [{ id: 'i1', unitCost: 10, product: { id: 'p1', costPrice: 3, name: 'Camiseta' } }],
      payment: { status: 'COMPLETED', providerFee: 1, netReceived: 2, providerPaymentId: 'mp-1' },
      createdAt: now,
    })
    expect(out).toEqual({
      id: 'o1',
      items: [{ id: 'i1', product: { id: 'p1', name: 'Camiseta' } }],
      payment: { status: 'COMPLETED' },
      createdAt: now,
    })
  })
})
