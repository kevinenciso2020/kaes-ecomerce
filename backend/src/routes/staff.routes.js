import { Router } from 'express'
import { validate } from '../middleware/validate.js'
import { adminLimiter } from '../middleware/rateLimit.middleware.js'
import { isAuth } from '../middleware/auth.middleware.js'
import { isStaff, requireStaffPermission as can, sanitizeStaffResponse } from '../middleware/staff.middleware.js'
import { productUpload, uploadConstants } from '../middleware/upload.middleware.js'
import { STAFF_PERMISSIONS as P } from '../config/staff-permissions.js'
import * as Staff from '../controllers/staff.controller.js'
import * as CatalogController from '../controllers/catalog.controller.js'
import {
  staffOrderStatus,
  staffListOrders,
  staffUpdateStock,
  staffMessageId,
  getStaff,
} from '../validators/staff.validator.js'
import {
  adminListProducts,
  adminProductId,
  adminImageId,
  adminCreateProduct,
  adminUpdateProduct,
  adminUpsertVariants,
  adminAddImages,
  adminCreateColor,
  adminCreateCategory,
  adminCreateCollection,
} from '../validators/admin-products.validator.js'
import { createCoupon as createCouponValidator } from '../validators/admin.validator.js'
import { catalogSizes } from '../validators/dashboard.validator.js'
import * as ShippingValidators from '../validators/shipping.validator.js'

/**
 * Portal del equipo (/equipo): supervisores y colaboradores. Cada ruta exige un
 * permiso vigente; las respuestas pasan por sanitizeStaffResponse, que quita
 * costos, ganancias y datos de pago.
 */
const router = Router()

router.use(isAuth, isStaff, adminLimiter, sanitizeStaffResponse)

router.get('/me', Staff.me)

// Pedidos
const ORDERS = [P.ORDERS_MANAGE, P.ORDERS_PREPARE]
router.get('/orders', can(...ORDERS), validate(staffListOrders), Staff.listOrders)
router.get('/orders/:id', can(...ORDERS), validate(getStaff), Staff.getOrder)
router.put('/orders/:id/status', can(...ORDERS), validate(staffOrderStatus), Staff.updateOrderStatus)

// Envíos (mismos permisos que pedidos; transportadoras e integraciones sólo el admin)
router.get('/shipping', can(...ORDERS), Staff.shippingOverview)
router.get('/shipping/orders', can(...ORDERS), validate(ShippingValidators.shipmentBoard), Staff.shippingBoard)
router.put('/orders/:id/shipment', can(...ORDERS), validate(ShippingValidators.setShipment), Staff.setShipment)
router.post(
  '/orders/:id/shipment/events',
  can(...ORDERS),
  validate(ShippingValidators.addShipmentEvent),
  Staff.addShipmentEvent,
)
router.post('/orders/:id/shipment/sync', can(...ORDERS), validate(getStaff), Staff.syncShipment)

// Productos: ver / existencias / gestión completa (supervisor)
const VIEW_PRODUCTS = [P.PRODUCTS_VIEW, P.STOCK_UPDATE, P.PRODUCTS_MANAGE]
router.get('/products', can(...VIEW_PRODUCTS), validate(adminListProducts), Staff.listProducts)
router.get('/products/:id', can(...VIEW_PRODUCTS), validate(adminProductId), Staff.getProduct)
router.patch(
  '/products/:id/stock',
  can(P.STOCK_UPDATE, P.PRODUCTS_MANAGE),
  validate(staffUpdateStock),
  Staff.updateStock,
)

const MANAGE = can(P.PRODUCTS_MANAGE)
const upload = productUpload.array('images', uploadConstants.MAX_FILES)
router.post('/products', MANAGE, upload, validate(adminCreateProduct), Staff.createProduct)
router.put('/products/:id', MANAGE, upload, validate(adminUpdateProduct), Staff.updateProduct)
router.post('/products/:id/images', MANAGE, upload, validate(adminAddImages), Staff.addProductImages)
router.delete(
  '/products/:id/images/:imageId',
  MANAGE,
  validate(adminProductId),
  validate(adminImageId),
  Staff.deleteProductImage,
)
router.patch(
  '/products/:id/images/:imageId/main',
  MANAGE,
  validate(adminProductId),
  validate(adminImageId),
  Staff.setMainImage,
)
router.patch('/products/:id/variants', MANAGE, validate(adminUpsertVariants), Staff.upsertVariants)
router.get('/categories', can(...VIEW_PRODUCTS), CatalogController.listCategories)
router.get('/colors', can(...VIEW_PRODUCTS), CatalogController.getColors)
router.get('/sizes', can(...VIEW_PRODUCTS), validate(catalogSizes), CatalogController.getSizes)
router.post('/categories', MANAGE, validate(adminCreateCategory), CatalogController.createCategory)
router.get('/collections', can(...VIEW_PRODUCTS), CatalogController.listCollections)
router.post('/collections', MANAGE, validate(adminCreateCollection), CatalogController.createCollection)
router.post('/colors', MANAGE, validate(adminCreateColor), CatalogController.createColor)
router.get('/tax', MANAGE, Staff.taxRate)

// Mensajes de contacto
router.get('/messages', can(P.MESSAGES_READ), Staff.listMessages)
router.put('/messages/:id/read', can(P.MESSAGES_READ), validate(staffMessageId), Staff.markMessageRead)

// Cupones
router.get('/coupons', can(P.COUPONS_CREATE), Staff.listCoupons)
router.post('/coupons', can(P.COUPONS_CREATE), validate(createCouponValidator), Staff.createCoupon)

// Ventas (sin ganancias)
router.get('/sales/summary', can(P.SALES_VIEW), Staff.salesSummary)

// Colaboradores (supervisor)
router.get('/team', can(P.TEAM_VIEW), Staff.listTeam)
router.get('/team/:id', can(P.TEAM_VIEW), validate(getStaff), Staff.getTeamMember)

export default router
