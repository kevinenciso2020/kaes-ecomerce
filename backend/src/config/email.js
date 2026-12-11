import nodemailer from 'nodemailer'
import { logger } from './logger.js'

// Envío de correo. Dos transportes con la MISMA interfaz `sendMail(opciones
// de nodemailer)`, para que email.service.js no cambie:
//  • RESEND_API_KEY definido → API HTTP de Resend (https). Railway bloquea el
//    SMTP saliente en los planes Free/Trial/Hobby, así que en producción se
//    usa este.
//  • Si no → SMTP con nodemailer (desarrollo local o plan Pro).

const RESEND_URL = 'https://api.resend.com/emails'
const RESEND_TIMEOUT_MS = 15000

const toList = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((s) => String(s).trim()).filter(Boolean)

/**
 * Convierte un adjunto de nodemailer ({ filename, content: Buffer|string }) al
 * formato de Resend (contenido en base64; el tipo lo deduce de la extensión).
 */
const toResendAttachment = (a) => ({
  filename: a.filename,
  content: Buffer.isBuffer(a.content)
    ? a.content.toString('base64')
    : Buffer.from(String(a.content ?? '')).toString('base64'),
})

export const createResendTransport = ({ apiKey, fetchFn = fetch } = {}) => ({
  kind: 'resend',
  async sendMail({ from, to, subject, html, text, replyTo, attachments }) {
    const body = {
      from,
      to: toList(to),
      subject,
      ...(html ? { html } : {}),
      ...(text ? { text } : {}),
      ...(replyTo ? { reply_to: toList(replyTo) } : {}),
      ...(attachments?.length ? { attachments: attachments.map(toResendAttachment) } : {}),
    }
    const res = await fetchFn(RESEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      const err = new Error(`Resend ${res.status}: ${data?.message || data?.name || 'error'}`)
      err.status = res.status
      throw err
    }
    return { messageId: data.id }
  },
  // Sin llamada de red: la clave se valida en el primer envío.
  async verify() {
    return true
  },
})

const createSmtpTransport = () => {
  const host = process.env.SMTP_HOST || 'smtp.gmail.com'
  const port = parseInt(process.env.SMTP_PORT || '587', 10)
  const secure = process.env.SMTP_SECURE === 'true'

  const transport = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
    // Si el puerto está bloqueado, fallar rápido en vez de colgar minutos.
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  })
  transport.kind = 'smtp'
  return transport
}

export const emailTransporter = process.env.RESEND_API_KEY
  ? createResendTransport({ apiKey: process.env.RESEND_API_KEY })
  : createSmtpTransport()

export const isEmailConfigured = () =>
  Boolean(process.env.RESEND_API_KEY || (process.env.SMTP_USER && process.env.SMTP_PASS))

export const verifyEmailConfig = async () => {
  try {
    await emailTransporter.verify()
    logger.info({ transport: emailTransporter.kind }, 'email.transporter_verified')
    return true
  } catch (error) {
    logger.error({ err: error, transport: emailTransporter.kind }, 'email.transporter_verify_failed')
    return false
  }
}
