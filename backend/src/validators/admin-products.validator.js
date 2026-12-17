import { body, param, query } from 'express-validator'

// imageUrls: JSON array o texto con URLs separadas por comas/saltos de línea.
// La validación fina la hace el servicio.
const imageUrlsRule = () =>
  body('imageUrls')
    .optional({ nullable: true })
    .custom((v) => {
      const raw = typeof v === 'string' ? v : JSON.stringify(v)
      if (raw.length > 20000) throw new Error('Demasiadas URLs de imágenes')
      return true
    })

// Sin mínimo ni máximo de negocio: cualquier precio mayor que 0. El único tope es técnico:
// las columnas son Decimal(10,2) (máx. 99.999.999,99) y precio final = base × (1 + IVA ≤ 30 %).
export const MAX_BASE_PRICE = 70000000
const MSG_PRECIO_MIN = 'El precio debe ser un número mayor que 0'
const MSG_PRECIO_MAX = 'El precio es demasiado alto para el sistema (máximo $70.000.000)'

const checkBasePrice = (v) => {
  const n = typeof v === 'number' || typeof v === 'string' ? Number(v) : NaN
  if (typeof v === 'string' && v.trim() === '') throw new Error(MSG_PRECIO_MIN)
  if (!Number.isFinite(n) || n <= 0) throw new Error(MSG_PRECIO_MIN)
  if (n > MAX_BASE_PRICE) throw new Error(MSG_PRECIO_MAX)
  return true
}

// Precio propio de una variante (opcional): si viene, número finito mayor que 0 y bajo el tope técnico.
const assertVariantPrices = (variants) => {
  for (const variant of variants) {
    const bp = variant?.basePrice
    if (bp === undefined || bp === null || bp === '') continue
    const n = typeof bp === 'number' || typeof bp === 'string' ? Number(bp) : NaN
    checkBasePrice(n)
  }
}

const MSG_OBSOLETO = 'El formulario está desactualizado: recarga la página antes de guardar.'
const MSG_DECIMALES = 'La tasa de IVA admite máximo 2 decimales'

// Un formulario viejo (pestaña abierta antes del despliegue) envía `price` en vez de `basePrice`.
const rejectObsoletePrice = () =>
  body('price').custom((_v, { req }) => {
    if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'price')) throw new Error(MSG_OBSOLETO)
    return true
  })

// Variante con `price` pero sin `basePrice` = formulario viejo (borraría los precios propios).
const assertNoObsoleteVariants = (variants) => {
  for (const variant of variants) {
    if (variant && typeof variant === 'object' && 'price' in variant && !('basePrice' in variant)) {
      throw new Error(MSG_OBSOLETO)
    }
  }
}

const taxRateRule = () =>
  body('taxRate')
    .optional({ nullable: true })
    .isFloat({ min: 0, max: 30 })
    .withMessage('La tasa de IVA debe estar entre 0 y 30')
    .bail()
    .isDecimal({ decimal_digits: '0,2' })
    .withMessage(MSG_DECIMALES)

// Calidades Estándar/Premium (JSON). Ver parseQualities en admin-products.service.js.
const qualitiesRule = () =>
  body('qualities')
    .optional({ nullable: true })
    .custom((v) => {
      let q = v
      if (typeof v === 'string') {
        try {
          q = JSON.parse(v)
        } catch {
          throw new Error('qualities debe ser JSON válido')
        }
      }
      if (!q || typeof q !== 'object' || Array.isArray(q)) throw new Error('qualities debe ser un objeto')
      if (!q.enabled) return true
      const pr = q.premium
      if (!pr || typeof pr !== 'object') throw new Error('Faltan los datos de la calidad Premium')
      try {
        checkBasePrice(pr.basePrice)
      } catch (err) {
        throw new Error(`Premium: ${err.message}`)
      }
      if (String(q.standardSpecs || '').length > 2000 || String(pr.specs || '').length > 2000) {
        throw new Error('Las especificaciones no pueden superar los 2000 caracteres')
      }
      if (pr.costPrice !== undefined && pr.costPrice !== null && String(pr.costPrice).trim() !== '') {
        const n = Number(pr.costPrice)
        if (!Number.isFinite(n) || n < 0 || n > MAX_BASE_PRICE) throw new Error('Premium: el costo no es válido')
      }
      if (pr.stock !== undefined && !(Number.isInteger(Number(pr.stock)) && Number(pr.stock) >= 0)) {
        throw new Error('Premium: el stock debe ser entero positivo')
      }
      if (pr.description !== undefined && pr.description !== null) {
        if (typeof pr.description !== 'string') throw new Error('Premium: la descripción debe ser texto')
        if (pr.description.length > 5000) throw new Error('Premium: la descripción no puede superar 5000 caracteres')
      }
      if (
        pr.lowStockThreshold !== undefined &&
        pr.lowStockThreshold !== null &&
        pr.lowStockThreshold !== '' &&
        !(Number.isInteger(Number(pr.lowStockThreshold)) && Number(pr.lowStockThreshold) >= 0)
      ) {
        throw new Error('Premium: la alerta de stock debe ser entero positivo')
      }
      if (pr.sizeIds !== undefined) {
        if (!Array.isArray(pr.sizeIds) || pr.sizeIds.some((s) => typeof s !== 'string' || s.length > 100)) {
          throw new Error('Premium: sizeIds debe ser un array de ids')
        }
      }
      if (pr.variants !== undefined) {
        if (!Array.isArray(pr.variants)) throw new Error('Premium: variants debe ser array')
        assertNoObsoleteVariants(pr.variants)
        assertVariantPrices(pr.variants)
      }
      return true
    })

const collectionIdRule = () =>
  body('collectionId')
    .optional({ nullable: true })
    .isString()
    .isLength({ max: 100 })
    .withMessage('collectionId inválido')

export const adminListProducts = [
  query('page').optional().isInt({ min: 1 }).withMessage('La página debe ser un entero positivo'),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('El límite debe estar entre 1 y 100'),
  query('search')
    .optional()
    .trim()
    .isLength({ max: 200 })
    .withMessage('La búsqueda no puede superar los 200 caracteres'),
  query('category')
    .optional()
    .trim()
    .isLength({ max: 100 })
    .withMessage('La categoría no puede superar los 100 caracteres'),
  query('isActive')
    .optional()
    .custom((v) => v === 'true' || v === 'false' || typeof v === 'boolean')
    .withMessage('isActive debe ser true o false'),
  query('lowStock')
    .optional()
    .custom((v) => v === 'true' || v === 'false' || typeof v === 'boolean')
    .withMessage('lowStock debe ser true o false'),
]

export const adminProductId = [
  param('id')
    .isString()
    .notEmpty()
    .withMessage('ID requerido')
    .isLength({ min: 1, max: 100 })
    .withMessage('ID inválido'),
]

export const adminImageId = [
  param('imageId')
    .isString()
    .notEmpty()
    .withMessage('imageId requerido')
    .isLength({ min: 1, max: 100 })
    .withMessage('imageId inválido'),
]

export const adminCreateProduct = [
  body('name')
    .trim()
    .notEmpty()
    .withMessage('El nombre es requerido')
    .isLength({ min: 2, max: 200 })
    .withMessage('El nombre debe tener entre 2 y 200 caracteres'),
  body('description')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 5000 })
    .withMessage('La descripción no puede superar los 5000 caracteres'),
  body('basePrice').notEmpty().withMessage('El precio sin IVA es requerido').custom(checkBasePrice),
  taxRateRule(),
  body('costPrice')
    .optional({ values: 'null' })
    .custom((v) => {
      if (typeof v === 'string' && v.trim() === '') return true // vacío = sin costo
      const n = Number(v)
      if (!Number.isFinite(n) || n < 0) throw new Error('El costo debe ser un número mayor o igual a 0')
      if (n > MAX_BASE_PRICE) throw new Error('El costo es demasiado alto')
      return true
    }),
  rejectObsoletePrice(),
  imageUrlsRule(),
  body('stock').optional({ nullable: true }).isInt({ min: 0 }).withMessage('El stock debe ser entero positivo'),
  body('lowStockThreshold')
    .optional({ nullable: true })
    .isInt({ min: 0 })
    .withMessage('lowStockThreshold debe ser entero positivo'),
  body('categoryId').optional().isString().withMessage('categoryId debe ser texto'),
  body('categorySlug').optional().isString().withMessage('categorySlug debe ser texto'),
  body('gender')
    .optional({ values: 'falsy' })
    .isIn(['HOMBRE', 'MUJER'])
    .withMessage('El género debe ser HOMBRE o MUJER'),
  qualitiesRule(),
  collectionIdRule(),
  body('categoryId').custom((value, { req }) => {
    if (!value && !req.body.categorySlug) {
      throw new Error('La categoría es requerida (categoryId o categorySlug)')
    }
    return true
  }),
  body('isFeatured')
    .optional()
    .custom((v) => v === 'true' || v === 'false' || typeof v === 'boolean')
    .withMessage('isFeatured debe ser boolean'),
  body('isActive')
    .optional()
    .custom((v) => v === 'true' || v === 'false' || typeof v === 'boolean')
    .withMessage('isActive debe ser boolean'),
  body('variants')
    .optional({ nullable: true })
    .custom((v) => {
      let parsed = v
      if (typeof v === 'string') {
        try {
          parsed = JSON.parse(v)
        } catch {
          throw new Error('variants debe ser JSON válido')
        }
      } else if (!Array.isArray(v)) {
        throw new Error('variants debe ser array')
      }
      if (Array.isArray(parsed)) {
        assertNoObsoleteVariants(parsed)
        assertVariantPrices(parsed)
      }
      return true
    }),
  body('sizeIds')
    .optional({ nullable: true })
    .custom((v) => {
      if (typeof v === 'string') {
        try {
          JSON.parse(v)
        } catch {
          throw new Error('sizeIds debe ser JSON válido')
        }
      } else if (!Array.isArray(v)) {
        throw new Error('sizeIds debe ser array')
      }
      return true
    }),
]

export const adminUpdateProduct = [
  ...adminProductId,
  body('name')
    .optional()
    .trim()
    .isLength({ min: 2, max: 200 })
    .withMessage('El nombre debe tener entre 2 y 200 caracteres'),
  body('description')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 5000 })
    .withMessage('La descripción no puede superar los 5000 caracteres'),
  body('basePrice').optional().custom(checkBasePrice),
  taxRateRule(),
  body('costPrice')
    .optional({ values: 'null' })
    .custom((v) => {
      if (typeof v === 'string' && v.trim() === '') return true // vacío = sin costo
      const n = Number(v)
      if (!Number.isFinite(n) || n < 0) throw new Error('El costo debe ser un número mayor o igual a 0')
      if (n > MAX_BASE_PRICE) throw new Error('El costo es demasiado alto')
      return true
    }),
  rejectObsoletePrice(),
  imageUrlsRule(),
  body('stock').optional().isInt({ min: 0 }).withMessage('El stock debe ser entero positivo'),
  body('lowStockThreshold').optional().isInt({ min: 0 }).withMessage('lowStockThreshold debe ser entero positivo'),
  body('categoryId').optional().isString(),
  body('categorySlug').optional().isString(),
  qualitiesRule(),
  collectionIdRule(),
  body('gender')
    .optional({ values: 'falsy' })
    .isIn(['HOMBRE', 'MUJER'])
    .withMessage('El género debe ser HOMBRE o MUJER'),
  body('isFeatured')
    .optional()
    .custom((v) => v === 'true' || v === 'false' || typeof v === 'boolean')
    .withMessage('isFeatured debe ser boolean'),
  body('isActive')
    .optional()
    .custom((v) => v === 'true' || v === 'false' || typeof v === 'boolean')
    .withMessage('isActive debe ser boolean'),
  body('variants')
    .optional({ nullable: true })
    .custom((v) => {
      let parsed = v
      if (typeof v === 'string') {
        try {
          parsed = JSON.parse(v)
        } catch {
          throw new Error('variants debe ser JSON válido')
        }
      } else if (!Array.isArray(v)) {
        throw new Error('variants debe ser array')
      }
      if (Array.isArray(parsed)) {
        assertNoObsoleteVariants(parsed)
        assertVariantPrices(parsed)
      }
      return true
    }),
  body('sizeIds')
    .optional({ nullable: true })
    .custom((v) => {
      if (typeof v === 'string') {
        try {
          JSON.parse(v)
        } catch {
          throw new Error('sizeIds debe ser JSON válido')
        }
      } else if (!Array.isArray(v)) {
        throw new Error('sizeIds debe ser array')
      }
      return true
    }),
]

export const adminUpsertVariants = [
  ...adminProductId,
  body('variants')
    .notEmpty()
    .withMessage('variants es requerido')
    .custom((v) => {
      const parsed = typeof v === 'string' ? JSON.parse(v) : v
      if (!Array.isArray(parsed)) throw new Error('variants debe ser array')
      for (const variant of parsed) {
        if (variant.stock !== undefined && (isNaN(parseInt(variant.stock)) || parseInt(variant.stock) < 0)) {
          throw new Error('Cada variant.stock debe ser entero positivo')
        }
      }
      assertNoObsoleteVariants(parsed)
      assertVariantPrices(parsed)
      return true
    }),
]

export const adminAddImages = [...adminProductId, imageUrlsRule()]

export const adminDeleteProduct = [
  ...adminProductId,
  query('hard').optional().isIn(['true', 'false']).withMessage('hard debe ser true o false'),
]

const hexRule = () =>
  body('hex')
    .trim()
    .matches(/^#[0-9A-Fa-f]{6}$/)
    .withMessage('El color debe ser un hex como #1A2B3C')

const idParam = () => param('id').isString().isLength({ min: 1, max: 100 }).withMessage('ID inválido')

export const adminCreateColor = [
  body('name')
    .trim()
    .isLength({ min: 2, max: 40 })
    .withMessage('El nombre del color debe tener entre 2 y 40 caracteres'),
  hexRule(),
]

export const adminUpdateColor = [
  idParam(),
  body('name')
    .optional()
    .trim()
    .isLength({ min: 2, max: 40 })
    .withMessage('El nombre del color debe tener entre 2 y 40 caracteres'),
  body('hex')
    .optional()
    .trim()
    .matches(/^#[0-9A-Fa-f]{6}$/)
    .withMessage('El color debe ser un hex como #1A2B3C'),
]

export const adminIdParam = [idParam()]

export const adminCreateCategory = [
  body('name')
    .trim()
    .isLength({ min: 2, max: 60 })
    .withMessage('El nombre de la categoría debe tener entre 2 y 60 caracteres'),
  body('description').optional({ nullable: true }).trim().isLength({ max: 300 }).withMessage('Máximo 300 caracteres'),
]

export const adminCreateCollection = [
  body('name')
    .trim()
    .isLength({ min: 2, max: 60 })
    .withMessage('El nombre de la colección debe tener entre 2 y 60 caracteres'),
]

export const adminUpdateCategory = [
  idParam(),
  body('name')
    .optional()
    .trim()
    .isLength({ min: 2, max: 60 })
    .withMessage('El nombre de la categoría debe tener entre 2 y 60 caracteres'),
  body('description').optional({ nullable: true }).trim().isLength({ max: 300 }).withMessage('Máximo 300 caracteres'),
]
