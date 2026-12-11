import { body, param, query } from 'express-validator'
import { STAFF_ROLES, STAFF_PERMISSIONS } from '../config/staff-permissions.js'

const ALL_PERMISSIONS = Object.values(STAFF_PERMISSIONS)

const duration = (path) => [
  body(`${path}.unlimited`).optional().isBoolean().withMessage('unlimited debe ser verdadero o falso'),
  body(`${path}.days`)
    .optional({ values: 'null' })
    .isInt({ min: 1, max: 3650 })
    .withMessage('La duración debe ser de 1 a 3650 días'),
  body(`${path}.until`).optional({ values: 'null' }).isISO8601().withMessage('Fecha de vencimiento inválida'),
]

const staffId = param('id').isString().isLength({ min: 1, max: 64 }).withMessage('id inválido')

export const listStaff = [query('role').isIn(STAFF_ROLES).withMessage('Rol inválido')]

export const getStaff = [staffId]

export const inviteStaff = [
  body('name')
    .trim()
    .notEmpty()
    .withMessage('El nombre es requerido')
    .isLength({ max: 100 })
    .withMessage('Nombre demasiado largo'),
  body('email').trim().isEmail().withMessage('Correo inválido').isLength({ max: 254 }),
  body('phone').optional({ values: 'falsy' }).trim().isLength({ max: 30 }).withMessage('Teléfono demasiado largo'),
  body('role').isIn(STAFF_ROLES).withMessage('Rol inválido'),
  body('permissions').optional().isArray({ max: ALL_PERMISSIONS.length }).withMessage('permissions debe ser una lista'),
  body('permissions.*.permission').isIn(ALL_PERMISSIONS).withMessage('Permiso inválido'),
  ...duration('permissions.*.duration'),
]

export const updateStaff = [
  staffId,
  body('name').optional().trim().notEmpty().withMessage('El nombre no puede quedar vacío').isLength({ max: 100 }),
  body('phone').optional({ values: 'null' }).trim().isLength({ max: 30 }),
  body('isActive').optional().isBoolean().withMessage('isActive debe ser verdadero o falso'),
]

export const setPermission = [
  staffId,
  param('permission').isIn(ALL_PERMISSIONS).withMessage('Permiso inválido'),
  body('active').isBoolean().withMessage('active debe ser verdadero o falso'),
  ...duration('duration'),
]

export const acceptInvitation = [
  body('token')
    .isString()
    .matches(/^[a-f0-9]{64}$/)
    .withMessage('El enlace de invitación no es válido'),
  body('password')
    .isString()
    .isLength({ min: 8, max: 72 })
    .withMessage('La contraseña debe tener entre 8 y 72 caracteres')
    .matches(/[A-Za-z]/)
    .withMessage('La contraseña debe tener al menos una letra')
    .matches(/\d/)
    .withMessage('La contraseña debe tener al menos un número'),
]

const STAFF_SETTABLE = ['PROCESSING', 'SHIPPED', 'DELIVERED']

export const staffOrderStatus = [
  staffId,
  body('status').isIn(STAFF_SETTABLE).withMessage('Estado no permitido para el equipo'),
  body('note')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 500 })
    .withMessage('La nota no puede superar 500 caracteres'),
]

export const staffListOrders = [
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 50 }),
  query('status')
    .optional()
    .isIn(['PENDING', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'REFUNDED']),
  query('search').optional().trim().isLength({ max: 100 }),
]

export const staffUpdateStock = [
  staffId,
  body('stock').optional().isInt({ min: 0, max: 1000000 }).withMessage('Existencias inválidas'),
  body('variants').optional().isArray({ max: 500 }),
  body('variants.*.id').isString().isLength({ min: 1, max: 64 }),
  body('variants.*.stock').isInt({ min: 0, max: 1000000 }).withMessage('Existencias inválidas'),
]

export const staffMessageId = [staffId, body('isRead').optional().isBoolean()]
