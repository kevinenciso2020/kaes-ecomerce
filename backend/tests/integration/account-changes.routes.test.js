import { describe, it, expect, vi, beforeEach } from 'vitest'
import jwt from 'jsonwebtoken'
import bcrypt from 'bcryptjs'
import crypto from 'crypto'

// Cambio de correo / contraseña del propio usuario y traspaso del
// administrador principal. Prisma mockeado.

vi.mock('../../src/config/prisma.js', () => ({
  prisma: {
    user: { findUnique: vi.fn(), update: vi.fn() },
    refreshToken: { deleteMany: vi.fn() },
    emailVerificationToken: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), deleteMany: vi.fn() },
    $transaction: vi.fn(),
  },
}))

vi.mock('../../src/middleware/upload.middleware.js', async () => {
  const { makeUploadMock } = await import('../mocks/upload.mock.js')
  return makeUploadMock()
})

const sendMail = vi.hoisted(() => vi.fn().mockResolvedValue({ messageId: 'test-id' }))
vi.mock('../../src/config/email.js', () => ({
  emailTransporter: { sendMail },
  verifyEmailConfig: vi.fn().mockResolvedValue(true),
}))

import request from 'supertest'
import { prisma } from '../../src/config/prisma.js'
import app from '../../src/app.js'

const tokenFor = (payload) => jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '15m' })
const PASSWORD = 'Clave12345'
let HASH

const user = (over = {}) => ({
  id: 'u1',
  name: 'Ana',
  email: 'ana@kaes.co',
  role: 'CUSTOMER',
  isActive: true,
  emailVerified: true,
  password: HASH,
  ...over,
})

beforeEach(async () => {
  vi.clearAllMocks()
  HASH ??= await bcrypt.hash(PASSWORD, 4)
  prisma.$transaction.mockResolvedValue([])
})

const customer = () => `Bearer ${tokenFor({ id: 'u1', email: 'ana@kaes.co', role: 'CUSTOMER', emailVerified: true })}`

describe('POST /api/v1/auth/change-email', () => {
  it('401 sin sesión', async () => {
    const res = await request(app).post('/api/v1/auth/change-email').send({ newEmail: 'n@kaes.co', password: PASSWORD })
    expect(res.status).toBe(401)
  })

  it('rechaza la contraseña incorrecta y no crea token', async () => {
    prisma.user.findUnique.mockResolvedValueOnce(user())
    const res = await request(app)
      .post('/api/v1/auth/change-email')
      .set('Authorization', customer())
      .send({ newEmail: 'nuevo@kaes.co', password: 'Otra12345' })
    expect(res.status).toBe(400)
    expect(prisma.emailVerificationToken.create).not.toHaveBeenCalled()
  })

  it('409 si el correo ya es de otra cuenta', async () => {
    prisma.user.findUnique.mockResolvedValueOnce(user()).mockResolvedValueOnce({ id: 'u2' })
    const res = await request(app)
      .post('/api/v1/auth/change-email')
      .set('Authorization', customer())
      .send({ newEmail: 'Otro@Kaes.co', password: PASSWORD })
    expect(res.status).toBe(409)
  })

  it('crea el token con el correo nuevo y envía el enlace a ESE correo', async () => {
    prisma.user.findUnique.mockResolvedValueOnce(user()).mockResolvedValueOnce(null)
    const res = await request(app)
      .post('/api/v1/auth/change-email')
      .set('Authorization', customer())
      .send({ newEmail: ' Nuevo@Kaes.co ', password: PASSWORD })
    expect(res.status).toBe(200)
    expect(prisma.emailVerificationToken.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'u1', newEmail: 'nuevo@kaes.co' }),
    })
    // el correo del usuario NO cambia todavía
    expect(prisma.user.update).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalled())
    expect(sendMail.mock.calls[0][0].to).toBe('nuevo@kaes.co')
    expect(sendMail.mock.calls[0][0].html).toContain('/auth/confirmar-correo?token=')
  })
})

describe('POST /api/v1/auth/confirm-email-change', () => {
  const record = (over = {}) => ({
    id: 't1',
    userId: 'u1',
    newEmail: 'nuevo@kaes.co',
    usedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
    user: user(),
    ...over,
  })

  it('aplica el correo nuevo, revoca sesiones y avisa al correo anterior', async () => {
    prisma.emailVerificationToken.findUnique.mockResolvedValueOnce(record())
    const res = await request(app).post('/api/v1/auth/confirm-email-change').send({ token: 'abc' })
    expect(res.status).toBe(200)
    expect(res.body.email).toBe('nuevo@kaes.co')
    expect(prisma.emailVerificationToken.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tokenHash: crypto.createHash('sha256').update('abc').digest('hex') },
      }),
    )
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: expect.objectContaining({ email: 'nuevo@kaes.co', emailVerified: true }),
    })
    expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } })
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalled())
    expect(sendMail.mock.calls[0][0].to).toBe('ana@kaes.co')
  })

  it('410 si el enlace expiró', async () => {
    prisma.emailVerificationToken.findUnique.mockResolvedValueOnce(record({ expiresAt: new Date(Date.now() - 1000) }))
    const res = await request(app).post('/api/v1/auth/confirm-email-change').send({ token: 'abc' })
    expect(res.status).toBe(410)
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  it('no acepta un token de verificación normal (sin newEmail)', async () => {
    prisma.emailVerificationToken.findUnique.mockResolvedValueOnce(record({ newEmail: null }))
    const res = await request(app).post('/api/v1/auth/confirm-email-change').send({ token: 'abc' })
    expect(res.status).toBe(400)
  })

  it('el enlace de cambio de correo no sirve en /verify-email', async () => {
    prisma.emailVerificationToken.findUnique.mockResolvedValueOnce(record({ user: user({ emailVerified: false }) }))
    const res = await request(app).get('/api/v1/auth/verify-email?token=abc')
    expect(res.status).toBe(400)
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })
})

describe('POST /api/v1/auth/change-password', () => {
  it('valida la política de contraseña', async () => {
    const res = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', customer())
      .send({ currentPassword: PASSWORD, newPassword: 'corta' })
    expect(res.status).toBe(400)
  })

  it('400 con la contraseña actual incorrecta', async () => {
    prisma.user.findUnique.mockResolvedValueOnce(user())
    const res = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', customer())
      .send({ currentPassword: 'Mala12345', newPassword: 'NuevaClave99' })
    expect(res.status).toBe(400)
    expect(prisma.user.update).not.toHaveBeenCalled()
  })

  it('cambia la contraseña y revoca las sesiones', async () => {
    prisma.user.findUnique.mockResolvedValueOnce(user())
    const res = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', customer())
      .send({ currentPassword: PASSWORD, newPassword: 'NuevaClave99' })
    expect(res.status).toBe(200)
    const data = prisma.user.update.mock.calls[0][0].data
    expect(await bcrypt.compare('NuevaClave99', data.password)).toBe(true)
    expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } })
  })
})

describe('POST /api/v1/admin/users/transfer-ownership', () => {
  const superAdmin = () =>
    `Bearer ${tokenFor({ id: 'sa', email: 'dueno@kaes.co', role: 'SUPER_ADMIN', emailVerified: true })}`
  const admin = () => `Bearer ${tokenFor({ id: 'ad', email: 'admin@kaes.co', role: 'ADMIN', emailVerified: true })}`
  const meRow = () => user({ id: 'sa', email: 'dueno@kaes.co', role: 'SUPER_ADMIN' })
  const send = (auth, body) =>
    request(app).post('/api/v1/admin/users/transfer-ownership').set('Authorization', auth).send(body)

  // isAdmin consulta la BD (findFirst/findUnique según implementación): se
  // responde con el propio usuario.
  beforeEach(() => {
    prisma.user.findFirst = vi.fn().mockResolvedValue({ id: 'sa', role: 'SUPER_ADMIN', isActive: true })
  })

  it('un ADMIN normal no puede traspasar', async () => {
    prisma.user.findFirst.mockResolvedValue({ id: 'ad', role: 'ADMIN', isActive: true })
    const res = await send(admin(), { email: 'x@kaes.co', password: PASSWORD })
    expect(res.status).toBe(403)
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  it('404 si no hay cuenta con ese correo', async () => {
    prisma.user.findUnique.mockResolvedValueOnce(meRow()).mockResolvedValueOnce(null)
    const res = await send(superAdmin(), { email: 'nadie@kaes.co', password: PASSWORD })
    expect(res.status).toBe(404)
  })

  it('400 con contraseña incorrecta', async () => {
    prisma.user.findUnique.mockResolvedValueOnce(meRow())
    const res = await send(superAdmin(), { email: 'nuevo@kaes.co', password: 'Mala12345' })
    expect(res.status).toBe(400)
  })

  it('409 si la cuenta destino no ha verificado el correo', async () => {
    prisma.user.findUnique
      .mockResolvedValueOnce(meRow())
      .mockResolvedValueOnce(user({ id: 'u9', emailVerified: false }))
    const res = await send(superAdmin(), { email: 'nuevo@kaes.co', password: PASSWORD })
    expect(res.status).toBe(409)
  })

  it('traspasa: destino SUPER_ADMIN, quien entrega queda ADMIN, sesiones revocadas', async () => {
    prisma.user.findUnique
      .mockResolvedValueOnce(meRow())
      .mockResolvedValueOnce(user({ id: 'u9', email: 'nuevo@kaes.co' }))
    const res = await send(superAdmin(), { email: 'Nuevo@kaes.co', password: PASSWORD })
    expect(res.status).toBe(200)
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u9' }, data: { role: 'SUPER_ADMIN' } })
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'sa' }, data: { role: 'ADMIN' } })
    expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { userId: { in: ['u9', 'sa'] } } })
  })
})
