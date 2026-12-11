import bcrypt from 'bcryptjs'
import crypto from 'crypto'
import { prisma } from '../config/prisma.js'
import { logger } from '../config/logger.js'
import {
  STAFF_PERMISSION_INFO,
  ROLE_STAFF_PERMISSIONS,
  STAFF_ROLE_LABELS,
  isStaffRole,
  isPermissionActive,
} from '../config/staff-permissions.js'
import { sendStaffInvitation } from './email.service.js'

const log = logger.child({ component: 'staff' })

const httpError = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { code } : {}) })

export const INVITATION_TTL_MS = 48 * 60 * 60 * 1000
const INVITATION_TOKEN_BYTES = 32
const MAX_PERMISSION_DAYS = 3650

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex')
const normalizeEmail = (email) =>
  String(email ?? '')
    .trim()
    .toLowerCase()

const STAFF_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  role: true,
  isActive: true,
  emailVerified: true,
  createdAt: true,
  lastLoginAt: true,
  invitedById: true,
}

// ─────────────────────────────────────────
// Permisos
// ─────────────────────────────────────────

/** Estado de un permiso para mostrarlo: active | expired | revoked | off. */
export const permissionStatus = (row, now = new Date()) => {
  if (!row) return 'off'
  if (row.revokedAt) return 'revoked'
  if (row.expiresAt && new Date(row.expiresAt) <= now) return 'expired'
  return 'active'
}

/** Todos los permisos posibles del rol, con su estado para esta persona. */
const permissionsView = (role, rows, now = new Date()) => {
  const byKey = new Map(rows.map((r) => [r.permission, r]))
  return (ROLE_STAFF_PERMISSIONS[role] || []).map((key) => {
    const row = byKey.get(key)
    return {
      key,
      ...STAFF_PERMISSION_INFO[key],
      status: permissionStatus(row, now),
      active: !!row && isPermissionActive(row, now),
      grantedAt: row?.grantedAt ?? null,
      expiresAt: row?.expiresAt ?? null,
      revokedAt: row?.revokedAt ?? null,
    }
  })
}

/** Claves de los permisos activos (lo usa el middleware en cada petición). */
export const getActivePermissionKeys = async (userId, role, db = prisma) => {
  const allowed = ROLE_STAFF_PERMISSIONS[role] || []
  const rows = await db.staffPermission.findMany({
    where: { userId, permission: { in: allowed }, revokedAt: null },
    select: { permission: true, expiresAt: true, revokedAt: true },
  })
  const now = new Date()
  return rows.filter((r) => isPermissionActive(r, now)).map((r) => r.permission)
}

/**
 * Convierte la duración pedida en fecha de vencimiento.
 * { unlimited: true } | { days: n } | { until: ISO } → Date | null (ilimitado).
 */
export const resolveExpiry = ({ unlimited, days, until } = {}, now = new Date()) => {
  if (unlimited) return null
  if (days !== undefined && days !== null) {
    const n = Number(days)
    if (!Number.isInteger(n) || n < 1 || n > MAX_PERMISSION_DAYS)
      throw httpError(400, 'La duración debe ser de 1 a 3650 días')
    return new Date(now.getTime() + n * 24 * 60 * 60 * 1000)
  }
  if (until) {
    const d = new Date(until)
    if (Number.isNaN(d.getTime())) throw httpError(400, 'Fecha de vencimiento inválida')
    if (d <= now) throw httpError(400, 'La fecha de vencimiento debe ser futura')
    if (d.getTime() - now.getTime() > MAX_PERMISSION_DAYS * 24 * 60 * 60 * 1000)
      throw httpError(400, 'La fecha de vencimiento es demasiado lejana')
    return d
  }
  throw httpError(400, 'Indica la duración del permiso (días, fecha o ilimitado)')
}

const getStaffUser = async (id, db = prisma) => {
  const user = await db.user.findUnique({ where: { id }, select: STAFF_SELECT })
  if (!user || !isStaffRole(user.role)) throw httpError(404, 'Persona del equipo no encontrada')
  return user
}

/** Da (activa) o revoca un permiso. Para darlo se indica la duración. */
export const setPermission = async (userId, permission, { active, duration }, actorId) => {
  const user = await getStaffUser(userId)
  const allowed = ROLE_STAFF_PERMISSIONS[user.role] || []
  if (!allowed.includes(permission)) {
    throw httpError(400, `Ese permiso no aplica para un ${STAFF_ROLE_LABELS[user.role].toLowerCase()}`)
  }

  const now = new Date()
  if (active) {
    const expiresAt = resolveExpiry(duration, now)
    await prisma.staffPermission.upsert({
      where: { userId_permission: { userId, permission } },
      create: { userId, permission, grantedAt: now, expiresAt, grantedById: actorId ?? null },
      update: { grantedAt: now, expiresAt, revokedAt: null, grantedById: actorId ?? null },
    })
  } else {
    await prisma.staffPermission.updateMany({
      where: { userId, permission, revokedAt: null },
      data: { revokedAt: now },
    })
  }
  log.info({ userId, permission, active: !!active, actorId }, 'staff.permission_changed')
  return getStaffMember(userId)
}

// ─────────────────────────────────────────
// Actividad y métricas
// ─────────────────────────────────────────

/** Registra lo que hizo alguien del equipo. Nunca rompe la petición si falla. */
export const recordActivity = async (userId, action, { entityType, entityId, meta } = {}) => {
  try {
    await prisma.staffActivity.create({
      data: { userId, action, entityType: entityType ?? null, entityId: entityId ?? null, meta: meta ?? undefined },
    })
  } catch (err) {
    log.warn({ err, userId, action }, 'staff.activity_record_failed')
  }
}

export const ACTIVITY_LABELS = {
  login: 'Inició sesión',
  'order.status_changed': 'Cambió el estado de un pedido',
  'shipment.updated': 'Registró la guía de un pedido',
  'shipment.event_added': 'Agregó una novedad de envío',
  'product.created': 'Creó un producto',
  'product.updated': 'Editó un producto',
  'product.images_changed': 'Cambió fotos de un producto',
  'product.variants_updated': 'Editó tallas/colores de un producto',
  'stock.updated': 'Actualizó existencias',
  'coupon.created': 'Creó un cupón',
  'message.read': 'Leyó un mensaje',
  'password.changed': 'Cambió su contraseña',
  'invitation.accepted': 'Activó su cuenta',
}

const METRIC_WINDOW_DAYS = 30

/** Métricas de los últimos 30 días + actividad reciente. */
export const getMetrics = async (userId, db = prisma) => {
  const since = new Date(Date.now() - METRIC_WINDOW_DAYS * 24 * 60 * 60 * 1000)
  const [byAction, ordersTouched, lastActivity, recent] = await Promise.all([
    db.staffActivity.groupBy({ by: ['action'], where: { userId, createdAt: { gte: since } }, _count: { _all: true } }),
    db.staffActivity.findMany({
      where: { userId, createdAt: { gte: since }, action: 'order.status_changed' },
      distinct: ['entityId'],
      select: { entityId: true },
    }),
    db.staffActivity.findFirst({
      where: { userId, action: { not: 'login' } },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    }),
    db.staffActivity.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 30 }),
  ])
  const counts = Object.fromEntries(byAction.map((r) => [r.action, r._count._all]))
  return {
    windowDays: METRIC_WINDOW_DAYS,
    logins: counts['login'] || 0,
    ordersHandled: ordersTouched.length,
    orderStatusChanges: counts['order.status_changed'] || 0,
    productsCreated: counts['product.created'] || 0,
    productsUpdated:
      (counts['product.updated'] || 0) +
      (counts['product.images_changed'] || 0) +
      (counts['product.variants_updated'] || 0),
    stockUpdates: counts['stock.updated'] || 0,
    couponsCreated: counts['coupon.created'] || 0,
    messagesRead: counts['message.read'] || 0,
    totalActions: Object.entries(counts)
      .filter(([k]) => k !== 'login')
      .reduce((s, [, n]) => s + n, 0),
    lastActivityAt: lastActivity?.createdAt ?? null,
    recentActivity: recent.map((a) => ({
      id: a.id,
      action: a.action,
      label: ACTIVITY_LABELS[a.action] || a.action,
      entityType: a.entityType,
      entityId: a.entityId,
      meta: a.meta,
      createdAt: a.createdAt,
    })),
  }
}

// ─────────────────────────────────────────
// Gestión (SUPER_ADMIN)
// ─────────────────────────────────────────

const presentMember = (user, permissionRows, now = new Date()) => {
  const permissions = permissionsView(user.role, permissionRows, now)
  return {
    ...user,
    roleLabel: STAFF_ROLE_LABELS[user.role],
    invitationPending: !user.emailVerified,
    permissions,
    activePermissions: permissions.filter((p) => p.active).length,
  }
}

export const listStaff = async (role) => {
  if (!isStaffRole(role)) throw httpError(400, 'Rol inválido')
  const users = await prisma.user.findMany({
    where: { role },
    select: { ...STAFF_SELECT, staffPermissions: true },
    orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
  })
  const now = new Date()
  return users.map(({ staffPermissions, ...u }) => presentMember(u, staffPermissions, now))
}

export const getStaffMember = async (id) => {
  const user = await getStaffUser(id)
  const [rows, metrics, invitedBy] = await Promise.all([
    prisma.staffPermission.findMany({ where: { userId: id } }),
    getMetrics(id),
    user.invitedById ? prisma.user.findUnique({ where: { id: user.invitedById }, select: { name: true } }) : null,
  ])
  return { ...presentMember(user, rows), invitedByName: invitedBy?.name ?? null, metrics }
}

const createInvitationToken = async (userId, db = prisma) => {
  const token = crypto.randomBytes(INVITATION_TOKEN_BYTES).toString('hex')
  // Una invitación nueva anula las anteriores sin usar.
  await db.passwordResetToken.deleteMany({ where: { userId, usedAt: null } })
  await db.passwordResetToken.create({
    data: { userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + INVITATION_TTL_MS) },
  })
  return token
}

/**
 * Crea la cuenta y envía la invitación. La contraseña inicial es aleatoria e
 * inservible: la persona pone la suya desde el enlace del correo.
 */
export const inviteStaff = async ({ name, email, phone, role, permissions = [] }, actor) => {
  if (!isStaffRole(role)) throw httpError(400, 'Rol inválido')
  const normalized = normalizeEmail(email)
  const existing = await prisma.user.findUnique({ where: { email: normalized }, select: { id: true } })
  if (existing) throw httpError(409, 'Ya existe una cuenta con ese correo. Usa otro correo para esta persona.')

  const allowed = ROLE_STAFF_PERMISSIONS[role]
  const now = new Date()
  const grants = []
  for (const p of permissions) {
    if (!allowed.includes(p.permission)) throw httpError(400, `El permiso ${p.permission} no aplica para este rol`)
    grants.push({ permission: p.permission, expiresAt: resolveExpiry(p.duration ?? { unlimited: true }, now) })
  }

  const randomPassword = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12)
  const { user, token } = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        name: String(name).trim(),
        email: normalized,
        phone: phone ? String(phone).trim() : null,
        role,
        password: randomPassword,
        emailVerified: false,
        isActive: true,
        invitedById: actor.id,
      },
      select: STAFF_SELECT,
    })
    if (grants.length) {
      await tx.staffPermission.createMany({
        data: grants.map((g) => ({
          userId: user.id,
          permission: g.permission,
          expiresAt: g.expiresAt,
          grantedById: actor.id,
          grantedAt: now,
        })),
      })
    }
    const token = await createInvitationToken(user.id, tx)
    return { user, token }
  })

  const emailSent = await sendStaffInvitation(
    { name: user.name, email: user.email, roleLabel: STAFF_ROLE_LABELS[role] },
    token,
  )
  log.info({ userId: user.id, role, actorId: actor.id, emailSent }, 'staff.invited')
  return { ...(await getStaffMember(user.id)), emailSent }
}

export const resendInvitation = async (id) => {
  const user = await getStaffUser(id)
  if (user.emailVerified) throw httpError(409, 'Esta persona ya activó su cuenta')
  const token = await createInvitationToken(user.id)
  const emailSent = await sendStaffInvitation(
    { name: user.name, email: user.email, roleLabel: STAFF_ROLE_LABELS[user.role] },
    token,
  )
  log.info({ userId: user.id, emailSent }, 'staff.invitation_resent')
  return { emailSent }
}

/** Datos básicos y activar/desactivar. Desactivar cierra sus sesiones. */
export const updateStaff = async (id, { name, phone, isActive }) => {
  await getStaffUser(id)
  const data = {}
  if (name !== undefined) data.name = String(name).trim()
  if (phone !== undefined) data.phone = phone ? String(phone).trim() : null
  if (isActive !== undefined) data.isActive = !!isActive
  await prisma.user.update({ where: { id }, data })
  if (isActive === false) await prisma.refreshToken.deleteMany({ where: { userId: id } })
  return getStaffMember(id)
}

// ─────────────────────────────────────────
// Invitación (la persona invitada)
// ─────────────────────────────────────────

export const acceptInvitation = async ({ token, password }) => {
  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hashToken(String(token)) },
    include: { user: { select: { id: true, role: true, emailVerified: true, isActive: true } } },
  })
  const invalid = () =>
    httpError(400, 'El enlace de invitación no es válido o ya fue usado. Pide uno nuevo.', 'INVITATION_INVALID')
  if (!record || record.usedAt || !isStaffRole(record.user.role) || record.user.emailVerified) throw invalid()
  if (record.expiresAt < new Date())
    throw httpError(400, 'El enlace de invitación venció. Pide uno nuevo.', 'INVITATION_EXPIRED')
  if (!record.user.isActive) throw httpError(403, 'Esta cuenta está desactivada')

  const hash = await bcrypt.hash(String(password), 12)
  const now = new Date()
  await prisma.$transaction([
    prisma.user.update({
      where: { id: record.user.id },
      data: { password: hash, emailVerified: true, emailVerifiedAt: now },
    }),
    prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: now } }),
  ])
  await recordActivity(record.user.id, 'invitation.accepted')
  return { ok: true }
}

// ─────────────────────────────────────────
// Portal /equipo
// ─────────────────────────────────────────

export const getMyProfile = async (userId) => {
  const user = await getStaffUser(userId)
  const rows = await prisma.staffPermission.findMany({ where: { userId } })
  const member = presentMember(user, rows)
  return { ...member, permissions: member.permissions }
}

/** Cambia sólo existencias: del producto (sin variantes) o de variantes suyas. */
export const updateStock = async (productId, { stock, variants } = {}) => {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: { id: true, name: true, variants: { select: { id: true } } },
  })
  if (!product) throw httpError(404, 'Producto no encontrado')
  const clamp = (n) => Math.max(0, Math.min(1_000_000, parseInt(n, 10) || 0))
  const ownIds = new Set(product.variants.map((v) => v.id))

  const ops = []
  if (Array.isArray(variants) && variants.length) {
    for (const v of variants) {
      if (!ownIds.has(v.id)) throw httpError(400, 'Una de las tallas no pertenece a este producto')
      ops.push(prisma.productVariant.update({ where: { id: v.id }, data: { stock: clamp(v.stock) } }))
    }
  } else if (stock !== undefined) {
    if (product.variants.length) throw httpError(400, 'Este producto maneja existencias por talla/color')
    ops.push(prisma.product.update({ where: { id: productId }, data: { stock: clamp(stock) } }))
  } else {
    throw httpError(400, 'Indica las existencias a guardar')
  }
  await prisma.$transaction(ops)
  return { productId, name: product.name, updated: ops.length }
}

/** Para el supervisor con «Colaboradores»: lista con métricas resumidas. */
export const listTeamForSupervisor = async () => {
  const users = await prisma.user.findMany({
    where: { role: 'COLLABORATOR' },
    select: { id: true, name: true, isActive: true, lastLoginAt: true, emailVerified: true },
    orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
  })
  const since = new Date(Date.now() - METRIC_WINDOW_DAYS * 24 * 60 * 60 * 1000)
  const counts = users.length
    ? await prisma.staffActivity.groupBy({
        by: ['userId'],
        where: { userId: { in: users.map((u) => u.id) }, createdAt: { gte: since }, action: { not: 'login' } },
        _count: { _all: true },
      })
    : []
  const byUser = new Map(counts.map((c) => [c.userId, c._count._all]))
  return users.map((u) => ({ ...u, invitationPending: !u.emailVerified, actions30d: byUser.get(u.id) || 0 }))
}

export const getCollaboratorActivity = async (id) => {
  const user = await prisma.user.findUnique({
    where: { id },
    select: { id: true, name: true, role: true, isActive: true, lastLoginAt: true },
  })
  if (!user || user.role !== 'COLLABORATOR') throw httpError(404, 'Colaborador no encontrado')
  return { ...user, metrics: await getMetrics(id) }
}
