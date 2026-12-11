import { describe, it, expect, vi, beforeEach } from 'vitest'
import jwt from 'jsonwebtoken'

vi.mock('../../src/config/prisma.js', () => ({
  prisma: {
    user: { findFirst: vi.fn() },
    socialSetting: { findUnique: vi.fn(), upsert: vi.fn() },
  },
}))

import request from 'supertest'
import app from '../../src/app.js'
import { prisma } from '../../src/config/prisma.js'

const token = (role) => jwt.sign({ id: 'u1', email: 'u@a.com', role }, process.env.JWT_SECRET, { expiresIn: '15m' })

const empty = { instagram: null, facebook: null, tiktok: null, x: null, whatsapp: null }

beforeEach(() => {
  vi.resetAllMocks()
  prisma.user.findFirst.mockResolvedValue({ id: 'u1' })
  prisma.socialSetting.findUnique.mockResolvedValue(null)
  prisma.socialSetting.upsert.mockResolvedValue({})
})

describe('GET /settings/social (público)', () => {
  it('sin fila devuelve todas las redes en null', async () => {
    const res = await request(app).get('/api/v1/settings/social')
    expect(res.status).toBe(200)
    expect(res.body).toEqual(empty)
    expect(res.headers['cache-control']).toContain('max-age=60')
  })

  it('devuelve sólo las redes configurables, sin campos internos', async () => {
    prisma.socialSetting.findUnique.mockResolvedValue({
      id: 1,
      instagram: 'https://instagram.com/kaes',
      facebook: null,
      tiktok: null,
      x: null,
      updatedById: 'u1',
      updatedAt: new Date(),
    })
    const res = await request(app).get('/api/v1/settings/social')
    expect(res.body).toEqual({ ...empty, instagram: 'https://instagram.com/kaes' })
  })
})

describe('PATCH /admin/social', () => {
  const patch = (role, body) =>
    request(app)
      .patch('/api/v1/admin/social')
      .set('Authorization', `Bearer ${token(role)}`)
      .send(body)

  it('SUPER_ADMIN guarda una red normalizada', async () => {
    prisma.socialSetting.findUnique.mockResolvedValue({ ...empty, tiktok: 'https://www.tiktok.com/@kaes' })
    const res = await patch('SUPER_ADMIN', { tiktok: 'www.tiktok.com/@kaes' })
    expect(res.status).toBe(200)
    expect(prisma.socialSetting.upsert).toHaveBeenCalledWith({
      where: { id: 1 },
      create: { id: 1, tiktok: 'https://www.tiktok.com/@kaes', updatedById: 'u1' },
      update: { tiktok: 'https://www.tiktok.com/@kaes', updatedById: 'u1' },
    })
    expect(res.body.tiktok).toBe('https://www.tiktok.com/@kaes')
  })

  it('WhatsApp: guarda el número como enlace wa.me', async () => {
    prisma.socialSetting.findUnique.mockResolvedValue({ ...empty, whatsapp: 'https://wa.me/573177775704' })
    const res = await patch('SUPER_ADMIN', { whatsapp: '317 777 5704' })
    expect(res.status).toBe(200)
    expect(prisma.socialSetting.upsert.mock.calls[0][0].update).toEqual({
      whatsapp: 'https://wa.me/573177775704',
      updatedById: 'u1',
    })
    expect(res.body.whatsapp).toBe('https://wa.me/573177775704')
  })

  it('vacío quita la red', async () => {
    const res = await patch('SUPER_ADMIN', { instagram: '' })
    expect(res.status).toBe(200)
    expect(prisma.socialSetting.upsert.mock.calls[0][0].update).toEqual({ instagram: null, updatedById: 'u1' })
  })

  it('rechaza un enlace de otro dominio', async () => {
    const res = await patch('SUPER_ADMIN', { facebook: 'https://phishing.com/facebook' })
    expect(res.status).toBe(400)
    expect(res.body.error || JSON.stringify(res.body)).toMatch(/facebook\.com/)
    expect(prisma.socialSetting.upsert).not.toHaveBeenCalled()
  })

  it('rechaza redes desconocidas y cuerpos vacíos', async () => {
    expect((await patch('SUPER_ADMIN', { youtube: 'https://youtube.com/k' })).status).toBe(400)
    expect((await patch('SUPER_ADMIN', {})).status).toBe(400)
    expect(prisma.socialSetting.upsert).not.toHaveBeenCalled()
  })

  it('un ADMIN no puede cambiarlas', async () => {
    const res = await patch('ADMIN', { x: 'https://x.com/kaes' })
    expect(res.status).toBe(403)
    expect(prisma.socialSetting.upsert).not.toHaveBeenCalled()
  })

  it('sin sesión → 401', async () => {
    const res = await request(app).patch('/api/v1/admin/social').send({ x: 'https://x.com/kaes' })
    expect(res.status).toBe(401)
  })
})

describe('GET /admin/social', () => {
  it('un ADMIN puede verlas', async () => {
    const res = await request(app)
      .get('/api/v1/admin/social')
      .set('Authorization', `Bearer ${token('ADMIN')}`)
    expect(res.status).toBe(200)
    expect(res.body).toEqual(empty)
  })
})
