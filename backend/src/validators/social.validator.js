import { body } from 'express-validator'
import { SOCIAL_NETWORKS, MAX_URL_LENGTH } from '../services/social-settings.service.js'

const NETWORKS = Object.keys(SOCIAL_NETWORKS)

export const updateSocialLinks = [
  body()
    .custom((b) => {
      if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Error('Cuerpo inválido')
      const keys = Object.keys(b)
      if (keys.length === 0) throw new Error('Indica al menos una red social')
      const unknown = keys.find((k) => !NETWORKS.includes(k))
      if (unknown) throw new Error(`Red social no válida: ${unknown}`)
      return true
    }),
  ...NETWORKS.map((k) =>
    body(k)
      .optional({ values: 'null' })
      .isString().withMessage(`El enlace de ${SOCIAL_NETWORKS[k].label} debe ser texto`)
      .bail()
      .isLength({ max: MAX_URL_LENGTH }).withMessage(`El enlace de ${SOCIAL_NETWORKS[k].label} es demasiado largo`)),
]
