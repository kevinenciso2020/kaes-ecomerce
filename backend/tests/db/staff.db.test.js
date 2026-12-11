import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'

const sent = []
vi.mock('../../src/services/email.service.js', () => ({
  sendOrderConfirmation: vi.fn().mockResolvedValue(true),
  sendOrderCancelled: vi.fn().mockResolvedValue(true),
  sendVerificationEmail: vi.fn().mockResolvedValue(true),
  sendPasswordResetEmail: vi.fn().mockResolvedValue(true),
  sendContactNotification: vi.fn().mockResolvedValue(true),
  sendEmailChangeConfirmation: vi.fn().mockResolvedValue(true),
  sendAccountSecurityNotice: vi.fn().mockResolvedValue(true),
  sendStaffInvitation: vi.fn(async (user, token) => {
    sent.push({ user, token })
    return true
  }),
}))

const { prisma } = await import('../../src/config/prisma.js')
const Staff = await import('../../src/services/staff.service.js')
const { loginUser } = await import('../../src/services/auth.service.js')

let owner

beforeEach(async () => {
  sent.length = 0
  await prisma.$executeRawUnsafe(
    'TRUNCATE "staff_activities", "staff_permissions", "password_reset_tokens", "refresh_tokens", "users" CASCADE',
  )
  owner = await prisma.user.create({
    data: { email: 'dueno@k.co', password: 'x', name: 'Dueño', role: 'SUPER_ADMIN', emailVerified: true },
  })
})

afterAll(async () => {
  await prisma.$disconnect()
})

describe('Equipo (BD real)', () => {
  it('invitar → aceptar → iniciar sesión; el enlace sirve una sola vez', async () => {
    const member = await Staff.inviteStaff(
      {
        name: 'Ana',
        email: 'Ana@K.co',
        role: 'COLLABORATOR',
        permissions: [{ permission: 'orders.prepare', duration: { unlimited: true } }],
      },
      owner,
    )
    expect(member.invitationPending).toBe(true)
    expect(member.email).toBe('ana@k.co')
    expect(sent).toHaveLength(1)

    // Antes de aceptar no puede entrar (la contraseña inicial es aleatoria).
    await expect(loginUser({ email: 'ana@k.co', password: 'Clave12345' })).rejects.toMatchObject({ status: 401 })

    await Staff.acceptInvitation({ token: sent[0].token, password: 'Clave12345' })
    const session = await loginUser({ email: 'ana@k.co', password: 'Clave12345' })
    expect(session.user.role).toBe('COLLABORATOR')

    await expect(Staff.acceptInvitation({ token: sent[0].token, password: 'Otra12345' })).rejects.toMatchObject({
      code: 'INVITATION_INVALID',
    })

    const after = await Staff.getStaffMember(member.id)
    expect(after.invitationPending).toBe(false)
    expect(after.lastLoginAt).not.toBeNull()
    expect(after.metrics.logins).toBe(1)
  })

  it('no reutiliza el correo de una cuenta existente', async () => {
    await prisma.user.create({ data: { email: 'cliente@k.co', password: 'x', name: 'Cliente' } })
    await expect(
      Staff.inviteStaff({ name: 'C', email: 'cliente@k.co', role: 'SUPERVISOR' }, owner),
    ).rejects.toMatchObject({ status: 409 })
  })

  it('reenviar invitación anula el enlace anterior', async () => {
    const m = await Staff.inviteStaff({ name: 'Leo', email: 'leo@k.co', role: 'SUPERVISOR' }, owner)
    await Staff.resendInvitation(m.id)
    await expect(Staff.acceptInvitation({ token: sent[0].token, password: 'Clave12345' })).rejects.toMatchObject({
      code: 'INVITATION_INVALID',
    })
    await expect(Staff.acceptInvitation({ token: sent[1].token, password: 'Clave12345' })).resolves.toEqual({
      ok: true,
    })
  })

  it('permisos: dar con vencimiento, vencer, revocar y volver a dar', async () => {
    const m = await Staff.inviteStaff({ name: 'Sol', email: 'sol@k.co', role: 'SUPERVISOR' }, owner)
    expect(await Staff.getActivePermissionKeys(m.id, 'SUPERVISOR')).toEqual([])

    await Staff.setPermission(m.id, 'orders.manage', { active: true, duration: { days: 7 } }, owner.id)
    expect(await Staff.getActivePermissionKeys(m.id, 'SUPERVISOR')).toEqual(['orders.manage'])

    // Vence
    await prisma.staffPermission.updateMany({
      where: { userId: m.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    })
    expect(await Staff.getActivePermissionKeys(m.id, 'SUPERVISOR')).toEqual([])
    const expired = await Staff.getStaffMember(m.id)
    expect(expired.permissions.find((p) => p.key === 'orders.manage').status).toBe('expired')

    // Se vuelve a dar ilimitado y luego se revoca
    await Staff.setPermission(m.id, 'orders.manage', { active: true, duration: { unlimited: true } }, owner.id)
    expect(await Staff.getActivePermissionKeys(m.id, 'SUPERVISOR')).toEqual(['orders.manage'])
    const revoked = await Staff.setPermission(m.id, 'orders.manage', { active: false }, owner.id)
    expect(revoked.permissions.find((p) => p.key === 'orders.manage').status).toBe('revoked')
    expect(await Staff.getActivePermissionKeys(m.id, 'SUPERVISOR')).toEqual([])
  })

  it('un permiso de supervisor no se le puede dar a un colaborador', async () => {
    const m = await Staff.inviteStaff({ name: 'Eva', email: 'eva@k.co', role: 'COLLABORATOR' }, owner)
    await expect(
      Staff.setPermission(m.id, 'sales.view', { active: true, duration: { unlimited: true } }, owner.id),
    ).rejects.toMatchObject({ status: 400 })
  })

  it('desactivar cierra sus sesiones', async () => {
    const m = await Staff.inviteStaff({ name: 'Ian', email: 'ian@k.co', role: 'SUPERVISOR' }, owner)
    await Staff.acceptInvitation({ token: sent[0].token, password: 'Clave12345' })
    await loginUser({ email: 'ian@k.co', password: 'Clave12345' })
    expect(await prisma.refreshToken.count({ where: { userId: m.id } })).toBe(1)
    await Staff.updateStaff(m.id, { isActive: false })
    expect(await prisma.refreshToken.count({ where: { userId: m.id } })).toBe(0)
    await expect(loginUser({ email: 'ian@k.co', password: 'Clave12345' })).rejects.toMatchObject({ status: 403 })
  })

  it('updateStock: sólo existencias y sólo variantes del producto', async () => {
    const cat = await prisma.category.create({ data: { name: 'Camisetas', slug: 'camisetas' } })
    const p = await prisma.product.create({
      data: {
        name: 'Básica',
        slug: 'basica',
        description: 'Camiseta',
        price: 50000,
        basePrice: 50000,
        stock: 3,
        categoryId: cat.id,
      },
    })
    await Staff.updateStock(p.id, { stock: 9 })
    const fresh = await prisma.product.findUnique({ where: { id: p.id } })
    expect(fresh.stock).toBe(9)
    expect(Number(fresh.price)).toBe(50000)
    await expect(Staff.updateStock(p.id, { variants: [{ id: 'ajena', stock: 1 }] })).rejects.toMatchObject({
      status: 400,
    })
  })
})
