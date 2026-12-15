/**
 * Datos de navegación de la tienda que se pintan en SSR en todas las páginas
 * (menú, footer, portada): categorías con productos y transportadoras activas.
 */
import { api } from './api.js'
import { ENVIA_CARRIERS } from './carriers.js'

// Caché por isolate del Worker, como en social.js: el header y el footer salen en
// todas las páginas y no deben consultar el API en cada render. Un cambio en el
// admin se ve en ~1 minuto.
const TTL_MS = 60_000
const RETRY_AFTER_ERROR_MS = 15_000

const cachedFetch = (load) => {
  let cached = null
  let expiresAt = 0
  const get = async () => {
    if (Date.now() < expiresAt) return cached
    try {
      cached = await load({ signal: AbortSignal.timeout(2000) })
      expiresAt = Date.now() + TTL_MS
    } catch {
      // Si el API falla se usa lo último conocido (o nada) sin romper la página.
      expiresAt = Date.now() + RETRY_AFTER_ERROR_MS
    }
    return cached
  }
  get.reset = () => {
    cached = null
    expiresAt = 0
  }
  return get
}

const loadCategories = cachedFetch((options) => api.categories.list(options))
const loadCarriers = cachedFetch((options) => api.settings.carriers(options))

/** Solo las categorías que tienen al menos un producto visible. */
export const withProducts = (categories) =>
  (Array.isArray(categories) ? categories : []).filter((c) => c?.slug && Number(c.productCount) > 0)

/** Categorías con productos ([] si el API no responde). */
export const getShopCategories = async () => withProducts(await loadCategories())

/** Logos de las transportadoras activas en la tienda, en el orden del admin. */
export const activeCarriers = (rows) => {
  const list = Array.isArray(rows) ? rows : []
  return list.map((row) => ENVIA_CARRIERS.find((c) => c.code === row?.code)).filter(Boolean)
}

/** Transportadoras activas con logo ([] si el API no responde). */
export const getShopCarriers = async () => activeCarriers(await loadCarriers())

/** Sólo para pruebas. */
export const _resetStorefrontCache = () => {
  loadCategories.reset()
  loadCarriers.reset()
}
