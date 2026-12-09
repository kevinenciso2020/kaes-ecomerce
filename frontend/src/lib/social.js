import { api } from './api.js'

/** Redes que se pueden configurar desde /admin/redes, en el orden en que se muestran. */
export const SOCIAL_NETWORKS = [
  { key: 'instagram', label: 'Instagram', domains: ['instagram.com'], placeholder: 'https://www.instagram.com/tu_usuario' },
  { key: 'facebook',  label: 'Facebook',  domains: ['facebook.com', 'fb.com', 'fb.me'], placeholder: 'https://www.facebook.com/tu_pagina' },
  { key: 'tiktok',    label: 'TikTok',    domains: ['tiktok.com'], placeholder: 'https://www.tiktok.com/@tu_usuario' },
  { key: 'x',         label: 'X (Twitter)', domains: ['x.com', 'twitter.com'], placeholder: 'https://x.com/tu_usuario' },
]

/** Sólo enlaces https al dominio de la red (el backend ya lo valida; esto es una segunda barrera). */
export const isSafeSocialUrl = (key, href) => {
  const net = SOCIAL_NETWORKS.find((n) => n.key === key)
  if (!net || typeof href !== 'string' || href === '') return false
  try {
    const url = new URL(href)
    const host = url.hostname.toLowerCase()
    return url.protocol === 'https:' && net.domains.some((d) => host === d || host.endsWith(`.${d}`))
  } catch {
    return false
  }
}

/** Redes con enlace, listas para pintar: [{ key, label, href }]. */
export const visibleSocials = (links) =>
  SOCIAL_NETWORKS
    .filter((n) => isSafeSocialUrl(n.key, links?.[n.key]))
    .map(({ key, label }) => ({ key, label, href: links[key] }))

// Caché por isolate del Worker: el footer sale en todas las páginas y no debe
// consultar el API en cada render. Un cambio en el admin se ve en ~1 minuto.
const TTL_MS = 60_000
const RETRY_AFTER_ERROR_MS = 15_000
let cached = null
let expiresAt = 0

/** Enlaces de las redes. Si el API falla, devuelve lo último conocido (o nada) sin romper la página. */
export const getSocialLinks = async () => {
  if (Date.now() < expiresAt) return cached || {}
  try {
    cached = await api.settings.social({ signal: AbortSignal.timeout(2000) })
    expiresAt = Date.now() + TTL_MS
  } catch {
    expiresAt = Date.now() + RETRY_AFTER_ERROR_MS
  }
  return cached || {}
}

/** Sólo para pruebas. */
export const _resetSocialCache = () => { cached = null; expiresAt = 0 }
