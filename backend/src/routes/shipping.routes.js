import { Router } from 'express'
import * as Shipping from '../controllers/shipping.controller.js'

// Rutas públicas de envíos: sólo webhooks de integradores (sin sesión; van
// firmados). El body llega crudo (Buffer) desde app.js.
const router = Router()

router.post('/webhooks/envia', Shipping.enviaWebhook)

export default router
