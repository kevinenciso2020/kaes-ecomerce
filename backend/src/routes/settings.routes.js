import { Router } from 'express'
import * as Social from '../controllers/social.controller.js'
import * as Shipping from '../controllers/shipping.controller.js'

const router = Router()

/** Ajustes públicos de la tienda (sin auth). */
router.get('/social', Social.getPublicLinks)
router.get('/carriers', Shipping.getPublicCarriers)

export default router
