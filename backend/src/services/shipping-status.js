/**
 * Utilidades puras del rastreo (sin BD): estados, textos y traducción de los
 * estados que mandan los integradores (Envia.com) a los nuestros.
 */

export const SHIPMENT_STATUSES = [
  'LABEL_CREATED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED', 'EXCEPTION', 'RETURNED',
]

export const SHIPMENT_STATUS_LABELS = {
  LABEL_CREATED:    'Guía creada',
  PICKED_UP:        'Recogido por la transportadora',
  IN_TRANSIT:       'En camino',
  OUT_FOR_DELIVERY: 'En reparto',
  DELIVERED:        'Entregado',
  EXCEPTION:        'Novedad en el envío',
  RETURNED:         'Devuelto al remitente',
}

export const SHIPMENT_PROVIDERS = ['MANUAL', 'ENVIA']

/**
 * Estados de Envia.com (catálogo "Created", "Picked Up", "Out for Delivery"…)
 * → nuestro ShipmentStatus. Lo desconocido se trata como "en camino".
 */
const ENVIA_STATUS_MAP = {
  'created':               'LABEL_CREATED',
  'pending':               'LABEL_CREATED',
  'out for pickup':        'LABEL_CREATED',
  '1 pickup attempt':      'LABEL_CREATED',
  'picked up':             'PICKED_UP',
  'shipped':               'IN_TRANSIT',
  'information':           'IN_TRANSIT',
  'redirected':            'IN_TRANSIT',
  'partially shipped':     'IN_TRANSIT',
  'partially delivered':   'IN_TRANSIT',
  'out for delivery':      'OUT_FOR_DELIVERY',
  'pickup at office':      'OUT_FOR_DELIVERY',
  'delivered':             'DELIVERED',
  'returned':              'RETURNED',
  'delivered at origin':   'RETURNED',
  'delayed':               'EXCEPTION',
  'delivery attempt':      'EXCEPTION',
  '1 delivery attempts':   'EXCEPTION',
  '2 delivery attempts':   'EXCEPTION',
  '3 delivery attempts':   'EXCEPTION',
  'address error':         'EXCEPTION',
  'undeliverable':         'EXCEPTION',
  'rejected':              'EXCEPTION',
  'lost':                  'EXCEPTION',
  'damaged':               'EXCEPTION',
  'return problem':        'EXCEPTION',
  'canceled':              'EXCEPTION',
}

export const mapEnviaStatus = (status) => {
  const key = String(status || '').trim().toLowerCase()
  return ENVIA_STATUS_MAP[key] || (key ? 'IN_TRANSIT' : null)
}

/**
 * Los eventos del historial traen el texto de la transportadora ("ENTREGADO",
 * "En reparto"…), no un estado del catálogo: se deduce por palabras clave.
 */
export const guessStatusFromText = (text) => {
  const t = String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  if (/devuel|devoluc|retorn/.test(t)) return 'RETURNED'
  if (/no entregad|novedad|fallid|rechaz|direccion errada|siniestr/.test(t)) return 'EXCEPTION'
  if (/entregad|delivered/.test(t)) return 'DELIVERED'
  if (/reparto|distribuci|out for delivery|en ruta de entrega/.test(t)) return 'OUT_FOR_DELIVERY'
  if (/recogid|recolect|admitid|picked up|recibido en/.test(t)) return 'PICKED_UP'
  if (/guia (generada|creada)|created/.test(t)) return 'LABEL_CREATED'
  return 'IN_TRANSIT'
}

/**
 * Envia manda fechas "YYYY-MM-DD HH:MM:SS" sin zona: se asumen en hora de
 * Colombia (UTC-5). Devuelve null si no se puede leer.
 */
export const parseCarrierDate = (value) => {
  if (!value) return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  const s = String(value).trim()
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/)
  const d = m ? new Date(`${m[1]}T${m[2].length === 5 ? `${m[2]}:00` : m[2]}-05:00`) : new Date(s)
  return Number.isNaN(d.getTime()) ? null : d
}

/** Enlace de rastreo: la plantilla admite {guia}; sin plantilla no hay enlace. */
export const buildTrackingUrl = (template, trackingNumber) => {
  if (!template) return null
  return template.includes('{guia}')
    ? template.replaceAll('{guia}', encodeURIComponent(trackingNumber || ''))
    : template
}

/**
 * Normaliza la plantilla del enlace de rastreo que escribe el admin: vacío → null;
 * sólo https, sin usuario/contraseña. Devuelve el texto tal cual para conservar {guia}.
 */
export const normalizeTrackingTemplate = (value) => {
  if (value === null || value === undefined) return null
  const raw = String(value).trim()
  if (raw === '') return null
  if (raw.length > 300) throw Object.assign(new Error('El enlace de rastreo es demasiado largo'), { status: 400 })
  let url
  try {
    url = new URL(raw.replaceAll('{guia}', 'GUIA'))
  } catch {
    throw Object.assign(new Error('El enlace de rastreo no es válido'), { status: 400 })
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw Object.assign(new Error('El enlace de rastreo debe empezar por https://'), { status: 400 })
  }
  return raw
}
