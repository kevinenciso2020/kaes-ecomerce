import { body, param, query } from 'express-validator'
import { SHIPMENT_STATUSES, SHIPMENT_PROVIDERS } from '../services/shipping-status.js'
import { adminOrderId } from './admin-orders.validator.js'

export const carrierCode = [
  param('code')
    .isString()
    .trim()
    .notEmpty()
    .withMessage('Código de transportadora requerido')
    .isLength({ max: 40 })
    .withMessage('Código inválido'),
]

export const updateCarrier = [
  ...carrierCode,
  body('name')
    .optional()
    .isString()
    .withMessage('El nombre debe ser texto')
    .trim()
    .isLength({ min: 1, max: 80 })
    .withMessage('El nombre debe tener entre 1 y 80 caracteres'),
  body('trackingUrl')
    .optional({ nullable: true })
    .isString()
    .withMessage('El enlace debe ser texto')
    .isLength({ max: 300 })
    .withMessage('El enlace no puede superar 300 caracteres'),
  body('enviaCode')
    .optional({ nullable: true })
    .isString()
    .withMessage('El código de Envia debe ser texto')
    .isLength({ max: 40 })
    .withMessage('El código de Envia no puede superar 40 caracteres'),
  body('isActive').optional().isBoolean({ strict: true }).withMessage('isActive debe ser true o false'),
  body('sortOrder').optional().isInt({ min: 0, max: 1000 }).withMessage('sortOrder debe ser un entero entre 0 y 1000'),
]

export const shipmentBoard = [
  query('view')
    .optional()
    .isIn(['to_ship', 'in_transit', 'delivered'])
    .withMessage('view debe ser to_ship, in_transit o delivered'),
  query('page').optional().isInt({ min: 1 }).withMessage('page debe ser entero positivo'),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('limit debe estar entre 1 y 100'),
  query('search').optional().trim().isLength({ max: 200 }).withMessage('search no puede superar 200 caracteres'),
]

export const setShipment = [
  ...adminOrderId,
  body('carrierCode')
    .isString()
    .withMessage('Elige la transportadora')
    .trim()
    .notEmpty()
    .withMessage('Elige la transportadora')
    .isLength({ max: 40 })
    .withMessage('Transportadora inválida'),
  body('trackingNumber')
    .optional({ nullable: true })
    .isString()
    .withMessage('La guía debe ser texto')
    .trim()
    .isLength({ max: 60 })
    .withMessage('La guía no puede superar 60 caracteres')
    .matches(/^[A-Za-z0-9-]*$/)
    .withMessage('La guía solo puede tener letras, números y guiones'),
  body('provider')
    .optional()
    .isIn(SHIPMENT_PROVIDERS)
    .withMessage(`provider debe ser ${SHIPMENT_PROVIDERS.join(' o ')}`),
  body('estimatedDeliveryAt').optional({ nullable: true }).isISO8601().withMessage('La fecha estimada no es válida'),
  body('markShipped').optional().isBoolean({ strict: true }).withMessage('markShipped debe ser true o false'),
]

export const addShipmentEvent = [
  ...adminOrderId,
  body('status').isIn(SHIPMENT_STATUSES).withMessage('Estado del envío no válido'),
  body('description')
    .optional()
    .isString()
    .withMessage('La descripción debe ser texto')
    .trim()
    .isLength({ max: 500 })
    .withMessage('La descripción no puede superar 500 caracteres'),
  body('location')
    .optional({ nullable: true })
    .isString()
    .withMessage('La ubicación debe ser texto')
    .trim()
    .isLength({ max: 200 })
    .withMessage('La ubicación no puede superar 200 caracteres'),
  body('occurredAt').optional({ nullable: true }).isISO8601().withMessage('La fecha no es válida'),
]
