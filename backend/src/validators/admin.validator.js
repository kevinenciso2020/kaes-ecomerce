import { body, param, query } from 'express-validator'

export const createDiscount = [
  body('name')
    .trim()
    .notEmpty()
    .withMessage('El nombre del descuento es requerido')
    .isLength({ min: 2, max: 100 })
    .withMessage('El nombre debe tener entre 2 y 100 caracteres'),
  body('type')
    .notEmpty()
    .withMessage('El tipo de descuento es requerido')
    .trim()
    .isIn(['PERCENTAGE', 'FIXED'])
    .withMessage('Tipo de descuento inválido'),
  body('value')
    .notEmpty()
    .withMessage('El valor del descuento es requerido')
    .isFloat({ min: 0, max: 99999999 })
    .withMessage('El valor debe estar entre 0 y 99.999.999'),
  body('startsAt').optional().isISO8601().withMessage('La fecha de inicio debe ser una fecha válida (ISO 8601)'),
  body('endsAt').optional().isISO8601().withMessage('La fecha de fin debe ser una fecha válida (ISO 8601)'),
  body('productIds').optional().isArray().withMessage('Los IDs de productos deben ser un array'),
  body('productIds.*')
    .optional()
    .isString()
    .isLength({ min: 1, max: 100 })
    .withMessage('Cada ID de producto debe ser válido'),
  body('value').custom((v, { req }) => {
    if (req.body.type === 'PERCENTAGE' && Number(v) > 100) throw new Error('Un porcentaje no puede superar 100')
    return true
  }),
]

export const updateDiscount = [
  param('id').trim().notEmpty().withMessage('ID de descuento inválido'),
  body('name')
    .optional()
    .trim()
    .isLength({ min: 2, max: 100 })
    .withMessage('El nombre debe tener entre 2 y 100 caracteres'),
  body('type').optional().trim().isIn(['PERCENTAGE', 'FIXED']).withMessage('Tipo de descuento inválido'),
  body('value').optional().isFloat({ min: 0, max: 99999999 }).withMessage('El valor debe estar entre 0 y 99.999.999'),
  body('startsAt')
    .optional({ nullable: true, values: 'falsy' })
    .isISO8601()
    .withMessage('La fecha de inicio debe ser una fecha válida (ISO 8601)'),
  body('endsAt')
    .optional({ nullable: true, values: 'falsy' })
    .isISO8601()
    .withMessage('La fecha de fin debe ser una fecha válida (ISO 8601)'),
  body('isActive').optional().isBoolean().withMessage('isActive debe ser true o false'),
  body('productIds').optional().isArray().withMessage('Los IDs de productos deben ser un array'),
  body('productIds.*')
    .optional()
    .isString()
    .isLength({ min: 1, max: 100 })
    .withMessage('Cada ID de producto debe ser válido'),
]

export const deleteDiscount = [param('id').trim().notEmpty().withMessage('ID de descuento inválido')]

export const createCoupon = [
  body('code')
    .trim()
    .notEmpty()
    .withMessage('El código del cupón es requerido')
    .isLength({ min: 2, max: 50 })
    .withMessage('El código debe tener entre 2 y 50 caracteres'),
  body('type')
    .notEmpty()
    .withMessage('El tipo de cupón es requerido')
    .trim()
    .isIn(['PERCENTAGE', 'FIXED'])
    .withMessage('Tipo de cupón inválido'),
  body('value')
    .notEmpty()
    .withMessage('El valor del cupón es requerido')
    .isFloat({ min: 0, max: 99999999 })
    .withMessage('El valor debe estar entre 0 y 99.999.999'),
  body('minPurchase')
    .optional({ values: 'falsy' })
    .isFloat({ min: 0, max: 99999999 })
    .withMessage('La compra mínima debe estar entre 0 y 99.999.999'),
  body('maxUses')
    .optional({ values: 'falsy' })
    .isInt({ min: 1, max: 1000000 })
    .withMessage('Usos máximos debe ser un número entre 1 y 1.000.000. Déjalo vacío para usos ilimitados'),
  body('startsAt')
    .optional({ values: 'falsy' })
    .isISO8601()
    .withMessage('La fecha de inicio debe ser una fecha válida (ISO 8601)'),
  body('endsAt')
    .optional({ values: 'falsy' })
    .isISO8601()
    .withMessage('La fecha de fin debe ser una fecha válida (ISO 8601)'),
  body('firstPurchaseOnly').optional().isBoolean().withMessage('firstPurchaseOnly debe ser un valor booleano'),
  body('code')
    .matches(/^[A-Za-z0-9_-]+$/)
    .withMessage('El código solo puede tener letras, números, guion y guion bajo'),
  body('value').custom((v, { req }) => {
    if (req.body.type === 'PERCENTAGE' && Number(v) > 100) throw new Error('Un porcentaje no puede superar 100')
    return true
  }),
]

export const updateCoupon = [
  param('id')
    .notEmpty()
    .withMessage('El ID del cupón es requerido')
    .isLength({ min: 1, max: 100 })
    .withMessage('ID inválido'),
  body('code')
    .optional()
    .trim()
    .isLength({ min: 2, max: 50 })
    .withMessage('El código debe tener entre 2 y 50 caracteres'),
  body('type').optional().trim().isIn(['PERCENTAGE', 'FIXED']).withMessage('Tipo de cupón inválido'),
  body('value').optional().isFloat({ min: 0, max: 99999999 }).withMessage('El valor debe estar entre 0 y 99.999.999'),
  body('minPurchase')
    .optional({ values: 'falsy' })
    .isFloat({ min: 0, max: 99999999 })
    .withMessage('La compra mínima debe estar entre 0 y 99.999.999'),
  body('maxUses')
    .optional({ values: 'falsy' })
    .isInt({ min: 1, max: 1000000 })
    .withMessage('Usos máximos debe ser un número entre 1 y 1.000.000. Déjalo vacío para usos ilimitados'),
  body('startsAt')
    .optional({ values: 'falsy' })
    .isISO8601()
    .withMessage('La fecha de inicio debe ser una fecha válida (ISO 8601)'),
  body('endsAt')
    .optional({ values: 'falsy' })
    .isISO8601()
    .withMessage('La fecha de fin debe ser una fecha válida (ISO 8601)'),
  body('isActive').optional().isBoolean().withMessage('isActive debe ser un valor booleano'),
  body('firstPurchaseOnly').optional().isBoolean().withMessage('firstPurchaseOnly debe ser un valor booleano'),
]

export const getAllUsers = [
  query('page').optional().isInt({ min: 1 }).withMessage('La página debe ser un número entero positivo'),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('El límite debe estar entre 1 y 100'),
  query('search')
    .optional()
    .trim()
    .isLength({ max: 200 })
    .withMessage('La búsqueda no puede superar los 200 caracteres'),
  query('role').optional().trim().isIn(['CUSTOMER', 'ADMIN', 'SUPER_ADMIN']).withMessage('Rol inválido'),
]

export const transferOwnership = [
  body('email')
    .trim()
    .notEmpty()
    .withMessage('El correo es requerido')
    .isEmail()
    .withMessage('El correo debe ser válido')
    .customSanitizer((v) => (typeof v === 'string' ? v.trim().toLowerCase() : v)),
  body('password')
    .isString()
    .withMessage('Confirma con tu contraseña')
    .notEmpty()
    .withMessage('Confirma con tu contraseña')
    .isLength({ max: 200 })
    .withMessage('Contraseña inválida'),
]

export const getUserById = [
  param('id')
    .notEmpty()
    .withMessage('El ID de usuario es requerido')
    .isLength({ min: 1, max: 100 })
    .withMessage('ID inválido'),
]

export const updateUser = [
  param('id')
    .notEmpty()
    .withMessage('El ID de usuario es requerido')
    .isLength({ min: 1, max: 100 })
    .withMessage('ID inválido'),
  body('name')
    .optional()
    .trim()
    .notEmpty()
    .withMessage('El nombre no puede estar vacío')
    .isLength({ min: 2, max: 100 })
    .withMessage('El nombre debe tener entre 2 y 100 caracteres'),
  body('phone').optional().trim().isLength({ max: 30 }).withMessage('El teléfono no puede superar los 30 caracteres'),
  body('isActive').optional().isBoolean().withMessage('isActive debe ser un valor booleano'),
]

export const deleteUser = [
  param('id')
    .notEmpty()
    .withMessage('El ID de usuario es requerido')
    .isLength({ min: 1, max: 100 })
    .withMessage('ID inválido'),
]

export const updateUserRole = [
  param('id')
    .notEmpty()
    .withMessage('El ID de usuario es requerido')
    .isLength({ min: 1, max: 100 })
    .withMessage('ID inválido'),
  body('role')
    .notEmpty()
    .withMessage('El rol es requerido')
    .trim()
    .isIn(['CUSTOMER', 'ADMIN'])
    .withMessage('Rol inválido'),
]

export const resetUserPassword = [
  param('id')
    .notEmpty()
    .withMessage('El ID de usuario es requerido')
    .isLength({ min: 1, max: 100 })
    .withMessage('ID inválido'),
  body('password')
    .isString()
    .withMessage('La contraseña es requerida')
    .isLength({ min: 8, max: 72 })
    .withMessage('La contraseña debe tener entre 8 y 72 caracteres')
    .matches(/[A-Za-z]/)
    .withMessage('La contraseña debe tener al menos una letra')
    .matches(/\d/)
    .withMessage('La contraseña debe tener al menos un número'),
]
