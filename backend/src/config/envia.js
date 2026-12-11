import crypto from 'node:crypto'
import axios from 'axios'

/**
 * Envia.com — integrador de envíos (cotiza, genera guías y rastrea con varias
 * transportadoras colombianas: Interrapidísimo, Servientrega, Coordinadora, TCC…).
 * Opcional: sin ENVIA_API_KEY todo el rastreo es manual.
 *
 *  ENVIA_API_KEY         token de Envia (Configuración → Desarrolladores → API Keys).
 *                        Cada token sirve sólo en su ambiente (sandbox o producción).
 *  ENVIA_ENV             'production' o vacío/'sandbox'.
 *  ENVIA_WEBHOOK_SECRET  "Signing secret" del webhook (64 caracteres hex).
 *
 * Docs: https://docs.envia.com
 */
export const enviaConfig = () => {
  const production = process.env.ENVIA_ENV === 'production'
  return {
    apiKey: (process.env.ENVIA_API_KEY || '').trim(),
    webhookSecret: (process.env.ENVIA_WEBHOOK_SECRET || '').trim(),
    env: production ? 'production' : 'sandbox',
    // API de envíos: cotizar, generar guía, rastrear.
    shippingBase: production ? 'https://api.envia.com' : 'https://api-test.envia.com',
    // API de consultas: transportadoras disponibles, webhooks.
    queriesBase: production ? 'https://queries.envia.com' : 'https://queries.test.envia.com',
    // Panel web donde se crean el token y el webhook.
    panelUrl: production ? 'https://shipping.envia.com' : 'https://shipping-test.envia.com',
  }
}

export const isEnviaConfigured = () => Boolean(enviaConfig().apiKey)

const TIMEOUT_MS = 10_000

const client = (baseURL) =>
  axios.create({
    baseURL,
    timeout: TIMEOUT_MS,
    headers: { Authorization: `Bearer ${enviaConfig().apiKey}`, 'Content-Type': 'application/json' },
  })

// 424: el admin ve el mensaje (los 5xx se ocultan como "error interno").
const enviaError = (message, extra = {}) => Object.assign(new Error(message), { status: 424, ...extra })

/**
 * La API de envíos responde 200 con `meta: "error"` en la mayoría de fallos;
 * un token inválido llega como 401 en texto plano.
 */
const unwrap = (res) => {
  const body = res?.data
  if (!body || typeof body !== 'object' || body.meta === 'error') {
    const msg = body?.error?.message || body?.error?.description || 'Envia.com respondió con un error'
    throw enviaError(`Envia.com: ${msg}`, { code: body?.error?.code })
  }
  return body
}

const wrapHttp = async (fn) => {
  try {
    return unwrap(await fn())
  } catch (err) {
    if (err.status === 424) throw err
    if (err.response?.status === 401)
      throw enviaError(
        'Envia.com rechazó el token (ENVIA_API_KEY). Revisa que sea del ambiente correcto (sandbox o producción).',
      )
    throw enviaError('No se pudo conectar con Envia.com', { cause: err })
  }
}

/** Rastreo de una o varias guías (POST /ship/generaltrack/). */
export const enviaTrack = async (trackingNumbers) => {
  const body = await wrapHttp(() => client(enviaConfig().shippingBase).post('/ship/generaltrack/', { trackingNumbers }))
  return Array.isArray(body.data) ? body.data : []
}

/** Transportadoras habilitadas en la cuenta para envíos nacionales en Colombia. */
export const enviaAvailableCarriers = async () => {
  const body = await wrapHttp(() => client(enviaConfig().queriesBase).get('/available-carrier/CO/0/1'))
  return Array.isArray(body.data) ? body.data : []
}

/** Margen para aceptar la marca de tiempo de un webhook (Envia pide al menos 10 min). */
const WEBHOOK_MAX_AGE_MS = 15 * 60 * 1000

/**
 * Verifica un webhook firmado de Envia (tipos simpleTracking / ecommerceTracking):
 *   X-Webhook-Signature = "v1=" + hex(HMAC-SHA256(secreto, `${timestamp}.${evento}.${cuerpo}`))
 * El secreto se usa tal cual (no se decodifica de hex).
 */
export const verifyEnviaWebhook = ({ headers = {}, rawBody, now = Date.now() }) => {
  const secret = enviaConfig().webhookSecret
  if (!secret) return { valid: false, reason: 'secret_missing' }

  const h = (name) => {
    const v = headers[name] ?? headers[name.toLowerCase()]
    return Array.isArray(v) ? v[0] : v
  }
  const signature = h('x-webhook-signature')
  const timestamp = h('x-webhook-timestamp')
  const event = h('x-webhook-event')
  if (!signature || !timestamp || !event) return { valid: false, reason: 'headers_missing' }

  const ts = Number(timestamp)
  if (!Number.isFinite(ts) || Math.abs(now - ts) > WEBHOOK_MAX_AGE_MS)
    return { valid: false, reason: 'timestamp_out_of_range' }

  const body = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody ?? '')
  const expected = `v1=${crypto.createHmac('sha256', secret).update(`${timestamp}.${event}.${body}`).digest('hex')}`

  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(String(signature).trim().toLowerCase(), 'utf8')
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { valid: false, reason: 'signature_invalid' }
  return { valid: true, event, webhookId: h('x-webhook-id') || null }
}
