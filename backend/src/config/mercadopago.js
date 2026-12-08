import crypto from 'node:crypto'
import { MercadoPagoConfig } from 'mercadopago'

// MercadoPago es opcional: si MP_ACCESS_TOKEN no está configurado la app arranca
// igual y los endpoints de MP responden 503.
export const isMercadoPagoConfigured = () => Boolean(process.env.MP_ACCESS_TOKEN)

let client = null
export const getMpClient = () => {
  if (!isMercadoPagoConfigured()) return null
  if (!client) {
    client = new MercadoPagoConfig({
      accessToken: process.env.MP_ACCESS_TOKEN,
      options: { timeout: 10000 },
    })
  }
  return client
}

/**
 * Verifica el header x-signature de un webhook de MercadoPago.
 * Docs: manifest = "id:<data.id>;request-id:<x-request-id>;ts:<ts>;"
 *  - data.id viene en el QUERY (?data.id=123), no en req.query.id.
 *  - si data.id es alfanumérico se usa en minúsculas.
 *  - las partes cuyo valor no llega se omiten del manifest.
 * HMAC-SHA256 con la "clave secreta" de Webhooks (MP_WEBHOOK_SECRET).
 */
export const verifyMpSignature = ({ xSignature, xRequestId, dataId }) => {
  const secret = process.env.MP_WEBHOOK_SECRET
  if (!secret) return { valid: false, reason: 'secret_missing' }
  if (!xSignature) return { valid: false, reason: 'signature_missing' }

  let ts
  let v1
  for (const part of String(xSignature).split(',')) {
    const [key, ...rest] = part.split('=')
    const value = rest.join('=').trim()
    if (key.trim() === 'ts') ts = value
    if (key.trim() === 'v1') v1 = value
  }
  if (!ts || !v1) return { valid: false, reason: 'signature_malformed' }

  let manifest = ''
  if (dataId) manifest += `id:${String(dataId).toLowerCase()};`
  if (xRequestId) manifest += `request-id:${xRequestId};`
  manifest += `ts:${ts};`

  const expected = crypto.createHmac('sha256', secret).update(manifest).digest('hex')
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(v1.toLowerCase(), 'utf8')
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: 'signature_invalid' }
  }
  return { valid: true }
}

/**
 * Lo que MercadoPago le descuenta al vendedor en un pago, según su API:
 *  - providerFee: comisión de MP (ya incluye IVA)
 *  - taxWithheld: retenciones (fuente, ICA…), anticipos de impuestos
 *  - netReceived: lo que llega a la cuenta de MP
 * Usa los montos originales (si el pago se reembolsa, MP los devuelve, pero
 * la orden ya no cuenta como venta). Devuelve null en lo que MP no informe.
 */
export const mpFees = (payment) => {
  const fromSeller = (c) => !c.accounts || c.accounts.from === 'collector'
  const sum = (list) => list.reduce((acc, c) => acc + Number(c.amounts?.original ?? c.amount ?? 0), 0)

  const charges = Array.isArray(payment?.charges_details) ? payment.charges_details : null
  let providerFee = null
  let taxWithheld = null
  if (charges) {
    providerFee = sum(charges.filter((c) => c.type === 'fee' && fromSeller(c)))
    taxWithheld = sum(charges.filter((c) => c.type === 'tax' && fromSeller(c)))
  } else if (Array.isArray(payment?.fee_details)) {
    providerFee = sum(payment.fee_details.filter((f) => f.fee_payer === 'collector'))
  }
  const net = payment?.transaction_details?.net_received_amount
  return {
    providerFee,
    taxWithheld,
    netReceived: net === undefined || net === null ? null : Number(net),
  }
}

export default getMpClient
