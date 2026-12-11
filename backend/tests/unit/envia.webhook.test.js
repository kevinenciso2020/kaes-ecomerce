import crypto from 'node:crypto'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { verifyEnviaWebhook } from '../../src/config/envia.js'

const SECRET = 'a'.repeat(64)

const sign = (ts, event, body, secret = SECRET) =>
  `v1=${crypto.createHmac('sha256', secret).update(`${ts}.${event}.${body}`).digest('hex')}`

describe('verifyEnviaWebhook', () => {
  const now = 1_765_000_000_000
  const body = JSON.stringify({ type: 'tracking.simple', data: { trackingNumber: '123', status: 'Delivered' } })
  const headers = (over = {}) => ({
    'x-webhook-event': 'tracking.simple',
    'x-webhook-timestamp': String(now),
    'x-webhook-id': 'shu-1-3',
    'x-webhook-signature': sign(now, 'tracking.simple', body),
    ...over,
  })

  beforeEach(() => {
    process.env.ENVIA_WEBHOOK_SECRET = SECRET
  })
  afterEach(() => {
    delete process.env.ENVIA_WEBHOOK_SECRET
  })

  it('acepta una firma correcta y devuelve el id del webhook', () => {
    expect(verifyEnviaWebhook({ headers: headers(), rawBody: Buffer.from(body), now })).toEqual({
      valid: true,
      event: 'tracking.simple',
      webhookId: 'shu-1-3',
    })
  })

  it('rechaza un cuerpo alterado', () => {
    const r = verifyEnviaWebhook({
      headers: headers(),
      rawBody: Buffer.from(body.replace('Delivered', 'Returned')),
      now,
    })
    expect(r).toEqual({ valid: false, reason: 'signature_invalid' })
  })

  it('rechaza otro secreto, cabeceras faltantes y marcas de tiempo viejas', () => {
    expect(
      verifyEnviaWebhook({
        headers: headers({ 'x-webhook-signature': sign(now, 'tracking.simple', body, 'b'.repeat(64)) }),
        rawBody: body,
        now,
      }).valid,
    ).toBe(false)
    expect(
      verifyEnviaWebhook({ headers: headers({ 'x-webhook-signature': undefined }), rawBody: body, now }).reason,
    ).toBe('headers_missing')
    expect(verifyEnviaWebhook({ headers: headers(), rawBody: body, now: now + 60 * 60 * 1000 }).reason).toBe(
      'timestamp_out_of_range',
    )
  })

  it('sin secreto configurado no acepta nada', () => {
    delete process.env.ENVIA_WEBHOOK_SECRET
    expect(verifyEnviaWebhook({ headers: headers(), rawBody: body, now }).reason).toBe('secret_missing')
  })
})
