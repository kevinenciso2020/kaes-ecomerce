import { prisma } from '../config/prisma.js'

const httpError = (status, message) => Object.assign(new Error(message), { status })

/** Redes que admite la tienda y los dominios válidos para cada una. */
export const SOCIAL_NETWORKS = {
  instagram: { label: 'Instagram', domains: ['instagram.com'] },
  facebook: { label: 'Facebook', domains: ['facebook.com', 'fb.com', 'fb.me'] },
  tiktok: { label: 'TikTok', domains: ['tiktok.com'] },
  x: { label: 'X (Twitter)', domains: ['x.com', 'twitter.com'] },
  whatsapp: { label: 'WhatsApp', domains: ['wa.me', 'whatsapp.com'] },
}

export const MAX_URL_LENGTH = 300

const emptyLinks = () => Object.fromEntries(Object.keys(SOCIAL_NETWORKS).map((k) => [k, null]))

/**
 * WhatsApp admite el número a secas: «317 777 5704» o «+57 317 777 5704» → https://wa.me/573177775704.
 * Un celular colombiano de 10 dígitos (empieza por 3) recibe el indicativo 57.
 */
const whatsappFromNumber = (raw) => {
  let digits = raw.replace(/\D/g, '')
  if (digits.length === 10 && digits.startsWith('3')) digits = `57${digits}`
  if (digits.length < 11 || digits.length > 15) {
    throw httpError(
      400,
      'El número de WhatsApp no es válido: escribe el celular con indicativo, p. ej. 57 317 777 5704',
    )
  }
  return `https://wa.me/${digits}`
}

/**
 * Normaliza el enlace de una red: vacío → null; sin protocolo → https://;
 * sólo https y sólo el dominio de esa red (evita que se cuele un enlace a otro sitio).
 */
export const normalizeSocialUrl = (network, value) => {
  const cfg = SOCIAL_NETWORKS[network]
  if (!cfg) throw httpError(400, `Red social no válida: ${network}`)
  if (value === null || value === undefined) return null
  const raw = String(value).trim()
  if (raw === '') return null
  if (raw.length > MAX_URL_LENGTH) throw httpError(400, `El enlace de ${cfg.label} es demasiado largo`)
  if (network === 'whatsapp' && /^[+\d\s().-]+$/.test(raw)) return whatsappFromNumber(raw)

  let url
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`)
  } catch {
    throw httpError(400, `El enlace de ${cfg.label} no es válido`)
  }
  if (url.protocol === 'http:') url.protocol = 'https:'
  const host = url.hostname.toLowerCase()
  const domainOk = cfg.domains.some((d) => host === d || host.endsWith(`.${d}`))
  if (url.protocol !== 'https:' || !domainOk || url.username || url.password || url.port) {
    throw httpError(400, `El enlace de ${cfg.label} debe ser de ${cfg.domains[0]}`)
  }
  return url.toString()
}

/** Enlaces vigentes: { instagram, facebook, tiktok, x, whatsapp } con null en las redes sin enlace. */
export const getSocialLinks = async (db = prisma) => {
  const row = await db.socialSetting.findUnique({ where: { id: 1 } })
  const links = emptyLinks()
  if (row) for (const k of Object.keys(links)) links[k] = row[k] ?? null
  return links
}

/**
 * Actualiza sólo las redes que vengan en `patch` (cada red se guarda con su propio botón).
 * Un valor vacío o null quita la red.
 */
export const updateSocialLinks = async (patch, userId, db = prisma) => {
  const keys = Object.keys(patch || {}).filter((k) => k in SOCIAL_NETWORKS)
  if (keys.length === 0) throw httpError(400, 'Indica al menos una red social')

  const data = {}
  for (const k of keys) data[k] = normalizeSocialUrl(k, patch[k])

  await db.socialSetting.upsert({
    where: { id: 1 },
    create: { id: 1, ...data, updatedById: userId ?? null },
    update: { ...data, updatedById: userId ?? null },
  })
  return getSocialLinks(db)
}
