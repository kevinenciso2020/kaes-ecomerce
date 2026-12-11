import { prisma } from '../config/prisma.js'
import { logger } from '../config/logger.js'
import { captureError, captureMessage } from '../config/sentry.js'
import { sendTaxChangeAlert } from './email.service.js'
import { getTaxSetting } from './tax-settings.service.js'

import { isValidRate } from './tax.service.js'

const ENTIDADES = {
  nbsp: ' ',
  aacute: 'á',
  eacute: 'é',
  iacute: 'í',
  oacute: 'ó',
  uacute: 'ú',
  ntilde: 'ñ',
  Aacute: 'Á',
  Eacute: 'É',
  Iacute: 'Í',
  Oacute: 'Ó',
  Uacute: 'Ú',
  Ntilde: 'Ñ',
  uuml: 'ü',
  ordm: 'º',
  deg: '°',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
}

const codePoint = (n) => {
  try {
    return String.fromCodePoint(n)
  } catch {
    return ' '
  }
}

// `&amp;` va al final para no doble-decodificar (p. ej. "&amp;aacute;" debe quedar "&aacute;").
const decodeEntities = (s) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => codePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => codePoint(Number(n)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTIDADES[name] ?? m)
    .replace(/&amp;/gi, '&')

const toPlainText = (html) =>
  decodeEntities(String(html ?? '').replace(/<[^>]*>/g, ' '))
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase()

/**
 * Extrae la tarifa general del IVA del texto del art. 468 del Estatuto Tributario.
 * Es deliberadamente estricto: ante cualquier duda devuelve null (el job no hace nada).
 */
export const parseGeneralRate = (html) => {
  const text = toPlainText(html)
  const anchor = text.match(/articulo 468\./)
  if (!anchor) return null
  // Sólo se mira el tramo del propio artículo (hasta el siguiente "articulo NNN." o "NNN-N.").
  const rest = text.slice(anchor.index + anchor[0].length)
  const next = rest.search(/articulo \d+(?:-\d+)?\./)
  const article = next === -1 ? rest.slice(0, 1500) : rest.slice(0, next)

  const m = article.match(
    /tarifa general del impuesto sobre las ventas es del [^()]{0,80}\(\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*%\s*\)/,
  )
  if (!m) return null
  const rate = Number(m[1].replace(',', '.'))
  return isValidRate(rate) ? rate : null
}

const log = logger.child({ component: 'tax-check' })

const DEFAULT_SOURCE = 'https://www.secretariasenado.gov.co/senado/basedoc/estatuto_tributario_pr014.html'
const MIN_INTERVAL_MS = 23 * 60 * 60 * 1000
const FETCH_TIMEOUT_MS = 15000

const CHARSET_RE = /charset\s*=\s*["']?\s*([\w.:-]+)/i

const decodeConCharset = (bytes, charset) => {
  try {
    return new TextDecoder(charset).decode(bytes)
  } catch {
    return null
  } // charset desconocido
}

/**
 * Decodifica el cuerpo según, en orden: charset del header content-type, <meta charset> de los
 * primeros ~2048 bytes y, si no hay ninguno, UTF-8 estricto con respaldo a windows-1252.
 */
export const decodeBody = async (res) => {
  if (typeof res.arrayBuffer !== 'function') return res.text()
  const bytes = new Uint8Array(await res.arrayBuffer())

  const contentType = res.headers?.get?.('content-type') ?? ''
  let charset = contentType.match(CHARSET_RE)?.[1]
  if (!charset) {
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 2048))
    charset = head.match(/<meta[^>]+charset\s*=\s*["']?\s*([\w.:-]+)/i)?.[1]
  }
  if (charset) {
    const decoded = decodeConCharset(bytes, charset)
    if (decoded !== null) return decoded
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

/**
 * Compara la tasa guardada con la de la fuente oficial. NUNCA cambia precios ni la tasa:
 * si difiere, deja `pendingRate` y avisa (Sentry + correo, una sola vez por valor).
 * No lanza excepciones: el job de mantenimiento no debe caerse por esto.
 */
export const checkTaxRate = async ({ fetchFn = fetch, db = prisma, now = new Date(), force = false } = {}) => {
  const source = process.env.TAX_SOURCE_URL || DEFAULT_SOURCE
  try {
    const current = await getTaxSetting(db)
    // Tasa 0 = vendedor no responsable de IVA (persona natural en el RUT):
    // la tarifa general no le aplica, así que no se compara ni se alerta.
    if (Number(current.rate) === 0) return { status: 'not_applicable' }
    if (!force && current.lastCheckAt && now - new Date(current.lastCheckAt) < MIN_INTERVAL_MS) {
      return { status: 'skipped' }
    }

    const touch = (extra = {}) =>
      db.taxSetting.upsert({
        where: { id: 1 },
        update: { lastCheckAt: now, lastCheckSource: source, ...extra },
        create: { id: 1, lastCheckAt: now, lastCheckSource: source, ...extra },
      })

    let detected = null
    try {
      const res = await fetchFn(source, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      detected = parseGeneralRate(await decodeBody(res))
    } catch (err) {
      log.error({ err, source }, 'tax.check_failed')
      captureError(err, { job: 'tax-check', source })
      await touch()
      return { status: 'error' }
    }

    if (detected === null) {
      const err = new Error('No se pudo leer la tarifa de IVA en la fuente oficial')
      log.error({ source }, 'tax.check_unparseable')
      captureError(err, { job: 'tax-check', source })
      await touch()
      return { status: 'error' }
    }

    if (detected === current.rate) {
      await touch({ lastCheckRate: detected, pendingRate: null })
      return { status: 'unchanged', detected }
    }

    await touch({ lastCheckRate: detected, pendingRate: detected })
    if (current.pendingRate !== detected) {
      log.warn({ currentRate: current.rate, detected, source }, 'tax.rate_change_detected')
      captureMessage('La fuente oficial indica otra tarifa de IVA', { currentRate: current.rate, detected, source })
      const sent = await sendTaxChangeAlert({ currentRate: current.rate, detectedRate: detected, source })
      if (sent === false) log.warn({ currentRate: current.rate, detected }, 'tax.alert_email_not_sent')
    }
    return { status: 'pending', detected }
  } catch (err) {
    log.error({ err }, 'tax.check_crashed')
    captureError(err, { job: 'tax-check' })
    return { status: 'error' }
  }
}
