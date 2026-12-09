import { Router } from 'express'
import { validate } from '../middleware/validate.js'
import { adminLimiter } from '../middleware/rateLimit.middleware.js'

import {
  getDashboardStats, createDiscount, createCoupon, getCoupons, getDiscounts,
  updateDiscount, deleteDiscount,
  getAllUsers, getUserById, updateUser, deleteUser, updateUserRole,
  resetUserPassword, updateCoupon, transferOwnership,
} from '../controllers/admin.controller.js'

import {
  listContactMessages, readContactMessage, removeContactMessage,
} from '../controllers/contact.controller.js'

import * as AdminProducts from '../controllers/admin-products.controller.js'
import * as AdminOrders   from '../controllers/admin-orders.controller.js'
import * as Dashboard     from '../controllers/dashboard.controller.js'
import * as Catalog       from '../controllers/catalog.controller.js'

import {
  getAllUsers as getAllUsersValidator,
  getUserById as getUserByIdValidator,
  updateUser as updateUserValidator,
  deleteUser as deleteUserValidator,
  updateUserRole as updateUserRoleValidator,
  resetUserPassword as resetUserPasswordValidator,
  transferOwnership as transferOwnershipValidator,
  updateCoupon as updateCouponValidator,
  createCoupon as createCouponValidator,
  createDiscount as createDiscountValidator,
  updateDiscount as updateDiscountValidator,
  deleteDiscount as deleteDiscountValidator,
} from '../validators/admin.validator.js'

import { getAllContactMessages, markContactMessageRead } from '../validators/contact.validator.js'

import {
  adminListProducts, adminProductId, adminImageId,
  adminCreateProduct, adminUpdateProduct, adminUpsertVariants,
  adminAddImages, adminDeleteProduct, adminCreateColor, adminUpdateColor, adminIdParam,
  adminCreateCategory, adminUpdateCategory,
} from '../validators/admin-products.validator.js'

import {
  adminListOrders, adminOrderId, adminUpdateOrderStatus, adminEinvoiceDocId, adminReviewTransfer,
} from '../validators/admin-orders.validator.js'

import {
  dashboardSales, dashboardTopProducts, dashboardRecentOrders, dashboardLowStock,
  catalogSizes,
} from '../validators/dashboard.validator.js'

import { productUpload, uploadConstants } from '../middleware/upload.middleware.js'
import { isAuth, isAdmin } from '../middleware/auth.middleware.js'
import { canManageAdmins, authorizeRole } from '../middleware/authorization.middleware.js'
import * as Tax from '../controllers/tax.controller.js'
import { updateTaxRate } from '../validators/tax.validator.js'
import * as Social from '../controllers/social.controller.js'
import { updateSocialLinks } from '../validators/social.validator.js'
import * as AdminStaff from '../controllers/admin-staff.controller.js'
import * as Shipping from '../controllers/shipping.controller.js'
import * as ShippingValidators from '../validators/shipping.validator.js'
import * as StaffValidators from '../validators/staff.validator.js'

const router = Router()

const adminActionLogger = (req, res, next) => {
  req.log?.info({
    reqId: req.id,
    userId: req.user?.id,
    userRole: req.user?.role,
    ip: req.ip || req.connection?.remoteAddress,
    method: req.method,
    path: req.originalUrl,
  }, 'admin.action')
  next()
}

// Auth primero para que el rate limit cuente por usuario admin, no por IP.
router.use(isAuth, isAdmin, adminLimiter, adminActionLogger)

// ─────────────────────────────────────────
// Stats legacy (mantenido por compat con admin/index.astro que llama /admin/stats)
// ─────────────────────────────────────────
router.get('/stats', getDashboardStats)

// ─────────────────────────────────────────
// Catálogo canónico — colors & sizes
// ─────────────────────────────────────────
router.get   ('/colors',        Catalog.getColors)
router.post  ('/colors',        validate(adminCreateColor),   Catalog.createColor)
router.put   ('/colors/:id',    validate(adminUpdateColor),   Catalog.updateColor)
router.delete('/colors/:id',    validate(adminIdParam),       Catalog.deleteColor)
router.get   ('/sizes',         validate(catalogSizes),       Catalog.getSizes)

router.get   ('/categories',     Catalog.listCategories)
router.post  ('/categories',     validate(adminCreateCategory), Catalog.createCategory)
router.put   ('/categories/:id', validate(adminUpdateCategory), Catalog.updateCategory)
router.delete('/categories/:id', validate(adminIdParam),        Catalog.deleteCategory)

// ─────────────────────────────────────────
// IVA — la tasa la gestiona sólo el SUPER_ADMIN
// ─────────────────────────────────────────
router.get ('/tax',               Tax.getTax)
router.put ('/tax',               authorizeRole('SUPER_ADMIN'), validate(updateTaxRate), Tax.updateRate)
router.post('/tax/apply-pending', authorizeRole('SUPER_ADMIN'), Tax.applyPending)
router.post('/tax/check',         authorizeRole('SUPER_ADMIN'), Tax.checkNow)

// ─────────────────────────────────────────
// Redes sociales — enlaces del footer y de contacto (los cambia el SUPER_ADMIN)
// ─────────────────────────────────────────
router.get  ('/social', Social.getLinks)
router.patch('/social', authorizeRole('SUPER_ADMIN'), validate(updateSocialLinks), Social.updateLinks)

// ─────────────────────────────────────────
// Equipo — supervisores y colaboradores (sólo SUPER_ADMIN)
// ─────────────────────────────────────────
const superOnly = authorizeRole('SUPER_ADMIN')
router.get  ('/staff',                        superOnly, validate(StaffValidators.listStaff),     AdminStaff.list)
router.post ('/staff',                        superOnly, validate(StaffValidators.inviteStaff),   AdminStaff.invite)
router.get  ('/staff/:id',                    superOnly, validate(StaffValidators.getStaff),      AdminStaff.get)
router.patch('/staff/:id',                    superOnly, validate(StaffValidators.updateStaff),   AdminStaff.update)
router.put  ('/staff/:id/permissions/:permission', superOnly, validate(StaffValidators.setPermission), AdminStaff.setPermission)
router.post ('/staff/:id/resend-invitation',  superOnly, validate(StaffValidators.getStaff),      AdminStaff.resendInvitation)

// ─────────────────────────────────────────
// Products — CRUD admin
// multer ANTES del validator para que req.body tenga los datos del form.
// ─────────────────────────────────────────
router.get   ('/products',                            validate(adminListProducts),   AdminProducts.listProducts)
router.get   ('/products/low-stock',                  validate(adminListProducts),   AdminProducts.listLowStock)
router.get   ('/products/:id',                        validate(adminProductId),      AdminProducts.getProductById)
router.post  ('/products',                            productUpload.array('images', uploadConstants.MAX_FILES), validate(adminCreateProduct), AdminProducts.createProduct)
router.put   ('/products/:id',                        productUpload.array('images', uploadConstants.MAX_FILES), validate(adminUpdateProduct), AdminProducts.updateProduct)
router.delete('/products/:id',                        validate(adminDeleteProduct),  AdminProducts.deleteProduct)
router.patch ('/products/:id/restore',                validate(adminProductId),      AdminProducts.restoreProduct)
router.post  ('/products/:id/images',                 productUpload.array('images', uploadConstants.MAX_FILES), validate(adminAddImages), AdminProducts.addProductImages)
router.delete('/products/:id/images/:imageId',        validate(adminProductId), validate(adminImageId), AdminProducts.deleteProductImage)
router.patch ('/products/:id/images/:imageId/main',   validate(adminProductId), validate(adminImageId), AdminProducts.setMainImage)
router.patch ('/products/:id/variants',               validate(adminUpsertVariants), AdminProducts.upsertVariants)

// ─────────────────────────────────────────
// Orders — gestión admin
// ─────────────────────────────────────────
router.get   ('/orders',                            validate(adminListOrders),       AdminOrders.listOrders)
router.get   ('/orders/:id',                        validate(adminOrderId),          AdminOrders.getOrderById)
router.put   ('/orders/:id/status',                 validate(adminUpdateOrderStatus), AdminOrders.updateOrderStatus)
router.patch ('/orders/:id/resolve-review',         validate(adminOrderId),          AdminOrders.resolveReview)
router.post  ('/orders/:id/transfer/review',       validate(adminReviewTransfer),   AdminOrders.reviewTransfer)
router.get   ('/orders/:id/einvoice',               validate(adminOrderId),          AdminOrders.getOrderEinvoice)

// ─────────────────────────────────────────
// Envíos y rastreo — guía, novedades, transportadoras e integraciones
// ─────────────────────────────────────────
router.put   ('/orders/:id/shipment',               validate(ShippingValidators.setShipment),     Shipping.setShipment)
router.post  ('/orders/:id/shipment/events',        validate(ShippingValidators.addShipmentEvent), Shipping.addEvent)
router.post  ('/orders/:id/shipment/sync',          validate(adminOrderId),                       Shipping.sync)
router.get   ('/shipping',                          Shipping.overview)
router.get   ('/shipping/orders',                   validate(ShippingValidators.shipmentBoard),   Shipping.board)
router.get   ('/shipping/envia/carriers',           Shipping.enviaCarriers)
router.patch ('/shipping/carriers/:code',           validate(ShippingValidators.updateCarrier),   Shipping.updateCarrier)

// Facturación electrónica DIAN
router.post  ('/einvoice/:docId/retry',             validate(adminEinvoiceDocId),    AdminOrders.retryEinvoice)
router.get   ('/einvoice/:docId/xml',               validate(adminEinvoiceDocId),    AdminOrders.downloadEinvoiceXml)
router.get   ('/einvoice/:docId/pdf',               validate(adminEinvoiceDocId),    AdminOrders.downloadEinvoicePdf)

// ─────────────────────────────────────────
// Dashboard — agregaciones
// ─────────────────────────────────────────
router.get('/dashboard/overview',     Dashboard.getOverview)
router.get('/dashboard/sales',        validate(dashboardSales),        Dashboard.getSales)
router.get('/dashboard/top-products', validate(dashboardTopProducts),  Dashboard.getTopProducts)
router.get('/dashboard/by-category',  validate(dashboardSales),        Dashboard.getByCategory)
router.get('/dashboard/profit',       validate(dashboardSales),        Dashboard.getProfit)
router.get('/dashboard/recent-orders',validate(dashboardRecentOrders), Dashboard.getRecentOrders)
router.get('/dashboard/low-stock',    validate(dashboardLowStock),     Dashboard.getLowStock)

// ─────────────────────────────────────────
// Discounts & Coupons
// ─────────────────────────────────────────
router.get('/discounts',         getDiscounts)
router.post('/discounts',        validate(createDiscountValidator), createDiscount)
router.put('/discounts/:id',     validate(updateDiscountValidator), updateDiscount)
router.delete('/discounts/:id',  validate(deleteDiscountValidator), deleteDiscount)
router.get('/coupons',           getCoupons)
router.post('/coupons',          validate(createCouponValidator), createCoupon)
router.put('/coupons/:id',       validate(updateCouponValidator), updateCoupon)

// ─────────────────────────────────────────
// Users
// ─────────────────────────────────────────
router.post('/users/transfer-ownership', validate(transferOwnershipValidator), canManageAdmins, transferOwnership)
router.get('/users',              validate(getAllUsersValidator),         getAllUsers)
router.get('/users/:id',          validate(getUserByIdValidator),         getUserById)
router.put('/users/:id',          validate(updateUserValidator),          updateUser)
router.delete('/users/:id',       validate(deleteUserValidator),         deleteUser)
router.put('/users/:id/role',     validate(updateUserRoleValidator),     canManageAdmins, updateUserRole)
router.put('/users/:id/reset-password', validate(resetUserPasswordValidator), canManageAdmins, resetUserPassword)

// ─────────────────────────────────────────
// Mensajes de contacto
// ─────────────────────────────────────────
router.get('/messages',            validate(getAllContactMessages), listContactMessages)
router.put('/messages/:id/read',   validate(markContactMessageRead), readContactMessage)
router.delete('/messages/:id',     validate(adminIdParam), removeContactMessage)

export default router
