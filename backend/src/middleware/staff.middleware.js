import { prisma } from '../config/prisma.js'
import { isStaffRole } from '../config/staff-permissions.js'
import { getActivePermissionKeys } from '../services/staff.service.js'

/**
 * Sólo supervisores y colaboradores activos. Como en isAdmin, el rol del token
 * se confirma contra la BD; además se cargan los permisos VIGENTES en cada
 * petición, así revocar o que venza un permiso tiene efecto inmediato.
 */
export const isStaff = async (req, res, next) => {
  if (!req.user || !isStaffRole(req.user.role)) {
    req.log?.warn({ reqId: req.id, userId: req.user?.id, role: req.user?.role }, 'staff.forbidden')
    return res.status(403).json({ error: 'Acceso solo para el equipo de la tienda' })
  }
  try {
    const current = await prisma.user.findFirst({
      where: { id: req.user.id, isActive: true, role: req.user.role },
      select: { id: true },
    })
    if (!current) {
      req.log?.warn({ reqId: req.id, userId: req.user.id }, 'staff.token_outdated')
      return res
        .status(401)
        .json({ error: 'Tu sesión ya no es válida, inicia sesión de nuevo', code: 'SESSION_OUTDATED' })
    }
    req.staffPermissions = new Set(await getActivePermissionKeys(req.user.id, req.user.role))
    next()
  } catch (err) {
    next(err)
  }
}

/** Exige al menos uno de los permisos (activos) indicados. */
export const requireStaffPermission =
  (...perms) =>
  (req, res, next) => {
    if (perms.some((p) => req.staffPermissions?.has(p))) return next()
    req.log?.warn({ reqId: req.id, userId: req.user?.id, required: perms }, 'staff.permission_denied')
    return res.status(403).json({
      error: 'No tienes este permiso o ya venció. Pídeselo al administrador.',
      code: 'STAFF_PERMISSION_REQUIRED',
      required: perms,
    })
  }

// Campos que el equipo nunca debe recibir, estén donde estén en la respuesta.
const HIDDEN_KEYS = new Set([
  'costPrice',
  'unitCost',
  'providerFee',
  'taxWithheld',
  'netReceived',
  'profit',
  'paymentProofUrl',
  'paymentProofPublicId',
  'providerPaymentId',
  'providerResponse',
  'password',
  'electronicDocuments',
])

export const stripInternal = (value) => {
  if (Array.isArray(value)) return value.map(stripInternal)
  if (value && typeof value === 'object') {
    // Sólo objetos planos: Date, Decimal de Prisma, Buffer… se dejan tal cual.
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) return value
    const out = {}
    for (const [k, v] of Object.entries(value)) {
      if (HIDDEN_KEYS.has(k)) continue
      out[k] = stripInternal(v)
    }
    return out
  }
  return value
}

/** Envuelve res.json para quitar campos internos de todo lo que responde /staff. */
export const sanitizeStaffResponse = (req, res, next) => {
  const json = res.json.bind(res)
  res.json = (body) => json(stripInternal(body))
  next()
}
