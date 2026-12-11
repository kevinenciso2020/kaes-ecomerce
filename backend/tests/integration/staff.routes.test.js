import { describe, it, expect, vi, beforeEach } from 'vitest'
import jwt from 'jsonwebtoken'

vi.mock('../../src/config/prisma.js', () => ({
  prisma: { user: { findFirst: vi.fn() } },
}))

vi.mock('../../src/services/staff.service.js', () => ({
  getActivePermissionKeys: vi.fn(),
  recordActivity: vi.fn(),
  getMyProfile: vi.fn(),
  updateStock: vi.fn(),
  listTeamForSupervisor: vi.fn(),
  getCollaboratorActivity: vi.fn(),
  listStaff: vi.fn(),
  getStaffMember: vi.fn(),
  inviteStaff: vi.fn(),
  updateStaff: vi.fn(),
  setPermission: vi.fn(),
  resendInvitation: vi.fn(),
  acceptInvitation: vi.fn(),
}))

vi.mock('../../src/services/admin-orders.service.js', () => ({
  listOrders: vi.fn(),
  getOrderById: vi.fn(),
  updateOrderStatus: vi.fn(),
}))

vi.mock('../../src/services/admin-products.service.js', () => ({
  listProducts: vi.fn(),
  getProductById: vi.fn(),
  updateProduct: vi.fn(),
  createProduct: vi.fn(),
}))

import request from 'supertest'
import app from '../../src/app.js'
import { prisma } from '../../src/config/prisma.js'
import * as Staff from '../../src/services/staff.service.js'
import * as Orders from '../../src/services/admin-orders.service.js'
import * as Products from '../../src/services/admin-products.service.js'

const token = (role, id = 's1') =>
  jwt.sign({ id, email: 's@a.com', role }, process.env.JWT_SECRET, { expiresIn: '15m' })
const as = (req, role) => req.set('Authorization', `Bearer ${token(role)}`)

const order = (status) => ({
  id: 'o1',
  status,
  total: 50000,
  items: [{ id: 'i1', quantity: 1, unitCost: 20000, product: { id: 'p1', name: 'Camiseta', costPrice: 20000 } }],
  payment: {
    status: 'COMPLETED',
    provider: 'MERCADOPAGO',
    providerFee: 1000,
    netReceived: 49000,
    providerPaymentId: 'mp-1',
  },
  profit: { net: 28000 },
})

const withPerms = (...perms) => Staff.getActivePermissionKeys.mockResolvedValue(perms)

beforeEach(() => {
  vi.resetAllMocks()
  prisma.user.findFirst.mockResolvedValue({ id: 's1' })
  Staff.getActivePermissionKeys.mockResolvedValue([])
})

describe('acceso al portal /staff', () => {
  it.each(['CUSTOMER', 'ADMIN', 'SUPER_ADMIN'])('%s no entra (403)', async (role) => {
    const res = await as(request(app).get('/api/v1/staff/me'), role)
    expect(res.status).toBe(403)
  })

  it('sin sesión → 401', async () => {
    expect((await request(app).get('/api/v1/staff/me')).status).toBe(401)
  })

  it('cuenta desactivada o con otro rol en la BD → 401', async () => {
    prisma.user.findFirst.mockResolvedValue(null)
    const res = await as(request(app).get('/api/v1/staff/me'), 'SUPERVISOR')
    expect(res.status).toBe(401)
    expect(res.body.code).toBe('SESSION_OUTDATED')
  })

  it('sin el permiso (o vencido) → 403 STAFF_PERMISSION_REQUIRED', async () => {
    withPerms('messages.read')
    const res = await as(request(app).get('/api/v1/staff/orders'), 'COLLABORATOR')
    expect(res.status).toBe(403)
    expect(res.body.code).toBe('STAFF_PERMISSION_REQUIRED')
    expect(Orders.listOrders).not.toHaveBeenCalled()
  })
})

describe('pedidos', () => {
  it('colaborador con «Preparar pedidos» sólo lista pagados y sin datos internos', async () => {
    withPerms('orders.prepare')
    Orders.listOrders.mockResolvedValue({ orders: [order('CONFIRMED')], total: 1, page: 1, totalPages: 1 })
    const res = await as(request(app).get('/api/v1/staff/orders'), 'COLLABORATOR')
    expect(res.status).toBe(200)
    expect(Orders.listOrders.mock.calls[0][0].statusIn).toEqual(['CONFIRMED', 'PROCESSING', 'SHIPPED'])
    const body = JSON.stringify(res.body)
    for (const k of ['unitCost', 'costPrice', 'providerFee', 'netReceived', 'providerPaymentId', 'profit'])
      expect(body).not.toContain(k)
    expect(res.body.orders[0].payment).toEqual({ status: 'COMPLETED', provider: 'MERCADOPAGO' })
  })

  it('supervisor con «Pedidos» ve todos los estados', async () => {
    withPerms('orders.manage')
    Orders.listOrders.mockResolvedValue({ orders: [], total: 0, page: 1, totalPages: 0 })
    await as(request(app).get('/api/v1/staff/orders'), 'SUPERVISOR')
    expect(Orders.listOrders.mock.calls[0][0].statusIn).toBeUndefined()
  })

  it('colaborador no ve un pedido pendiente de pago', async () => {
    withPerms('orders.prepare')
    Orders.getOrderById.mockResolvedValue(order('PENDING'))
    const res = await as(request(app).get('/api/v1/staff/orders/o1'), 'COLLABORATOR')
    expect(res.status).toBe(404)
  })

  it('colaborador marca Enviado con la guía y queda registrado', async () => {
    withPerms('orders.prepare')
    Orders.getOrderById.mockResolvedValue(order('PROCESSING'))
    Orders.updateOrderStatus.mockResolvedValue({ ...order('SHIPPED'), changed: true })
    const res = await as(
      request(app).put('/api/v1/staff/orders/o1/status').send({ status: 'SHIPPED', note: 'Guía 123' }),
      'COLLABORATOR',
    )
    expect(res.status).toBe(200)
    expect(Orders.updateOrderStatus).toHaveBeenCalledWith('o1', 'SHIPPED', { changedById: 's1', note: 'Guía 123' })
    expect(Staff.recordActivity).toHaveBeenCalledWith(
      's1',
      'order.status_changed',
      expect.objectContaining({ entityId: 'o1', meta: expect.objectContaining({ from: 'PROCESSING', to: 'SHIPPED' }) }),
    )
  })

  it('colaborador no puede marcar Entregado', async () => {
    withPerms('orders.prepare')
    const res = await as(
      request(app).put('/api/v1/staff/orders/o1/status').send({ status: 'DELIVERED' }),
      'COLLABORATOR',
    )
    expect(res.status).toBe(403)
    expect(Orders.updateOrderStatus).not.toHaveBeenCalled()
  })

  it.each(['CONFIRMED', 'CANCELLED', 'REFUNDED'])('nadie del equipo puede pasar a %s', async (status) => {
    withPerms('orders.manage')
    const res = await as(request(app).put('/api/v1/staff/orders/o1/status').send({ status }), 'SUPERVISOR')
    expect(res.status).toBe(400)
    expect(Orders.updateOrderStatus).not.toHaveBeenCalled()
  })
})

describe('productos', () => {
  it('el supervisor no puede fijar el costo al editar', async () => {
    withPerms('products.manage')
    Products.updateProduct.mockResolvedValue({ id: 'p1', name: 'Nueva', costPrice: 9 })
    const res = await as(
      request(app).put('/api/v1/staff/products/p1').send({ name: 'Nueva', costPrice: 1 }),
      'SUPERVISOR',
    )
    expect(res.status).toBe(200)
    expect(Products.updateProduct.mock.calls[0][1]).not.toHaveProperty('costPrice')
    expect(res.body).not.toHaveProperty('costPrice')
  })

  it('el colaborador con «Ver productos» no puede editar', async () => {
    withPerms('products.view')
    const res = await as(request(app).put('/api/v1/staff/products/p1').send({ name: 'x' }), 'COLLABORATOR')
    expect(res.status).toBe(403)
  })

  it('el colaborador con «Actualizar stock» cambia existencias', async () => {
    withPerms('stock.update')
    Staff.updateStock.mockResolvedValue({ productId: 'p1', name: 'Camiseta', updated: 1 })
    Products.getProductById.mockResolvedValue({ id: 'p1', stock: 7, costPrice: 1 })
    const res = await as(request(app).patch('/api/v1/staff/products/p1/stock').send({ stock: 7 }), 'COLLABORATOR')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ id: 'p1', stock: 7 })
    expect(Staff.recordActivity).toHaveBeenCalledWith('s1', 'stock.updated', expect.anything())
  })
})

describe('gestión del equipo (/admin/staff)', () => {
  beforeEach(() => prisma.user.findFirst.mockResolvedValue({ id: 'a1' }))

  it('un ADMIN no puede ver ni invitar', async () => {
    expect((await as(request(app).get('/api/v1/admin/staff?role=SUPERVISOR'), 'ADMIN')).status).toBe(403)
    const res = await as(
      request(app).post('/api/v1/admin/staff').send({ name: 'Ana', email: 'ana@k.co', role: 'SUPERVISOR' }),
      'ADMIN',
    )
    expect(res.status).toBe(403)
    expect(Staff.inviteStaff).not.toHaveBeenCalled()
  })

  it('el SUPER_ADMIN invita con permisos y duración', async () => {
    Staff.inviteStaff.mockResolvedValue({ id: 's9' })
    const body = {
      name: 'Ana',
      email: 'ana@k.co',
      role: 'COLLABORATOR',
      permissions: [{ permission: 'orders.prepare', duration: { days: 7 } }],
    }
    const res = await as(request(app).post('/api/v1/admin/staff').send(body), 'SUPER_ADMIN')
    expect(res.status).toBe(201)
    expect(Staff.inviteStaff).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'ana@k.co', role: 'COLLABORATOR' }),
      expect.objectContaining({ id: 's1' }),
    )
  })

  it('rechaza roles que no son del equipo', async () => {
    const res = await as(
      request(app).post('/api/v1/admin/staff').send({ name: 'X', email: 'x@k.co', role: 'ADMIN' }),
      'SUPER_ADMIN',
    )
    expect(res.status).toBe(400)
  })

  it('dar y revocar un permiso', async () => {
    Staff.setPermission.mockResolvedValue({ id: 's9' })
    const res = await as(
      request(app)
        .put('/api/v1/admin/staff/s9/permissions/orders.manage')
        .send({ active: true, duration: { unlimited: true } }),
      'SUPER_ADMIN',
    )
    expect(res.status).toBe(200)
    expect(Staff.setPermission).toHaveBeenCalledWith(
      's9',
      'orders.manage',
      { active: true, duration: { unlimited: true } },
      's1',
    )
    const bad = await as(
      request(app).put('/api/v1/admin/staff/s9/permissions/usuarios.todo').send({ active: true }),
      'SUPER_ADMIN',
    )
    expect(bad.status).toBe(400)
  })
})

describe('POST /auth/accept-invitation', () => {
  it('token con formato inválido → 400 sin tocar la BD', async () => {
    const res = await request(app)
      .post('/api/v1/auth/accept-invitation')
      .send({ token: '123456', password: 'Clave12345' })
    expect(res.status).toBe(400)
    expect(Staff.acceptInvitation).not.toHaveBeenCalled()
  })

  it('contraseña débil → 400', async () => {
    const res = await request(app)
      .post('/api/v1/auth/accept-invitation')
      .send({ token: 'a'.repeat(64), password: 'corta' })
    expect(res.status).toBe(400)
  })

  it('válido → crea la contraseña', async () => {
    Staff.acceptInvitation.mockResolvedValue({ ok: true })
    const res = await request(app)
      .post('/api/v1/auth/accept-invitation')
      .send({ token: 'a'.repeat(64), password: 'Clave12345' })
    expect(res.status).toBe(200)
  })
})
