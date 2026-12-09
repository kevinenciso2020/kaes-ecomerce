import { Router } from 'express'
import * as Social from '../controllers/social.controller.js'

const router = Router()

/** Ajustes públicos de la tienda (sin auth). */
router.get('/social', Social.getPublicLinks)

export default router
